package herdrcore

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/nwverse/persona/server/internal/host"
)

const (
	controlWait  = 8 * time.Second
	maxWheel     = 120
	maxMouseCell = 4096
)

// Control is an interactive framed `terminal.attach` (`observe: false`) on herdr-core.
// While open, herdr-core sizes the terminal to this viewer's grid and forwards DATA frames
// directly to the PTY; closing detaches the viewer so herdr-core automatically restores the
// remaining active viewer's size (or its headless default).
type Control struct {
	conn      net.Conn
	channel   uint32
	writes    chan wireFrame
	writeDone chan struct{}
	closing   chan struct{}
	done      chan struct{}
	once      sync.Once

	fn     func(host.Frame)
	emitMu sync.Mutex
	seq    int64

	screenMu     sync.Mutex
	screen       *observedScreen
	screenClosed bool
	cols, rows   int

	mu        sync.Mutex
	reason    string
	readErr   error
	aborted   bool
	inFirstFn bool
}

var (
	_ host.Control  = (*Control)(nil)
	_ host.Mouser   = (*Control)(nil)
	_ host.Redrawer = (*Control)(nil)
)

// StartControl attaches interactively to terminal at cols × rows and streams redraw frames to fn.
// It returns once the initial paint has been delivered to fn (or fails within controlWait).
func (c *Client) StartControl(ctx context.Context, terminal string, cols, rows int, fn func(host.Frame)) (*Control, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if !validGrid(cols, rows) || cols > 65535 || rows > 65535 {
		return nil, fmt.Errorf("herdr-core: invalid control grid %dx%d", cols, rows)
	}
	startCtx, startCancel := context.WithTimeout(ctx, controlWait)
	defer startCancel()

	conn, err := c.dial(startCtx)
	if err != nil {
		return nil, err
	}
	stopHandshake := context.AfterFunc(startCtx, func() { _ = conn.Close() })
	if dl, ok := startCtx.Deadline(); ok {
		_ = conn.SetDeadline(dl)
	}
	r := bufio.NewReader(conn)
	if err := writeRequest(conn, 1, "hello", map[string]any{"framed": true}); err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	line, err := readLine(r, maxLine)
	if err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	var hello response
	if err := json.Unmarshal(line, &hello); err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	if err := hello.decode(nil); err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	request, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      2,
		"method":  "terminal.attach",
		"params": map[string]any{
			"terminal": terminal,
			"observe":  false,
			"history":  0,
			"cols":     cols,
			"rows":     rows,
		},
	})
	if err := writeFrame(conn, wireFrame{kind: streamData, data: request}); err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	f, err := readFrame(r)
	if err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	if f.channel != 0 || f.kind != streamData {
		stopHandshake()
		_ = conn.Close()
		return nil, errors.New("herdr-core: expected attach reply")
	}
	var reply response
	if err := json.Unmarshal(f.data, &reply); err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	var attached struct {
		Channel  uint32   `json:"channel"`
		Terminal Terminal `json:"terminal"`
	}
	if err := reply.decode(&attached); err != nil {
		stopHandshake()
		_ = conn.Close()
		return nil, err
	}
	if attached.Channel == 0 {
		stopHandshake()
		_ = conn.Close()
		return nil, errors.New("herdr-core: attach returned channel 0")
	}
	if !stopHandshake() {
		_ = conn.Close()
		if err := startCtx.Err(); err != nil {
			return nil, err
		}
		return nil, errors.New("herdr-core terminal control: handshake cancelled")
	}
	_ = conn.SetDeadline(time.Time{})

	w, h := cols, rows
	if validGrid(attached.Terminal.Cols, attached.Terminal.Rows) {
		w, h = attached.Terminal.Cols, attached.Terminal.Rows
	}
	s := &Control{
		conn:      conn,
		channel:   attached.Channel,
		writes:    make(chan wireFrame, 1024),
		writeDone: make(chan struct{}),
		closing:   make(chan struct{}),
		done:      make(chan struct{}),
		fn:        fn,
		screen:    newObservedScreen(w, h),
		cols:      w,
		rows:      h,
	}
	first := make(chan error)
	abortCh := make(chan struct{})
	firstFnDone := make(chan struct{})
	go s.writeLoop()
	go s.readLoop(r, first, abortCh, firstFnDone)

	select {
	case err := <-first:
		if err != nil {
			s.Close()
			<-s.done
			return nil, err
		}
		if ctx.Done() != nil {
			go func() {
				select {
				case <-ctx.Done():
					s.Close()
				case <-s.done:
				}
			}()
		}
		return s, nil
	case <-startCtx.Done():
		s.mu.Lock()
		s.aborted = true
		waitFirst := s.inFirstFn
		s.mu.Unlock()
		close(abortCh)
		s.Close()
		if waitFirst {
			<-firstFnDone
		}
		<-s.done
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("herdr-core terminal control: no initial paint")
	}
}

func (s *Control) closeScreen() {
	s.screenMu.Lock()
	var sc *observedScreen
	if !s.screenClosed {
		s.screenClosed = true
		sc = s.screen
	}
	s.screenMu.Unlock()
	if sc != nil {
		sc.close()
	}
}

func (s *Control) snapshotFrame() (host.Frame, bool) {
	s.screenMu.Lock()
	defer s.screenMu.Unlock()
	if s.screenClosed || !s.screen.ready {
		return host.Frame{}, false
	}
	return host.Frame{
		Full:   true,
		Width:  s.screen.vt.Width(),
		Height: s.screen.vt.Height(),
		Data:   base64.StdEncoding.EncodeToString([]byte(s.screen.redraw())),
	}, true
}

func (s *Control) emitSnapshot() bool {
	s.emitMu.Lock()
	defer s.emitMu.Unlock()
	frame, ok := s.snapshotFrame()
	if !ok {
		return false
	}
	s.seq++
	frame.Seq = s.seq
	if s.fn != nil {
		s.fn(frame)
	}
	return true
}

func (s *Control) readLoop(r io.Reader, first chan<- error, abortCh <-chan struct{}, firstFnDone chan struct{}) {
	defer close(s.done)
	defer s.closeScreen()
	defer s.Close()

	started, discard := false, false
loop:
	for {
		f, err := readFrame(r)
		if err != nil {
			s.mu.Lock()
			if s.readErr == nil {
				s.readErr = err
			}
			s.mu.Unlock()
			break
		}
		if f.channel != s.channel {
			continue
		}
		switch f.kind {
		case streamResize:
			if len(f.data) != 4 {
				continue
			}
			w, h := int(binary.LittleEndian.Uint16(f.data)), int(binary.LittleEndian.Uint16(f.data[2:]))
			if !validGrid(w, h) {
				continue
			}
			s.screenMu.Lock()
			if !s.screenClosed {
				s.cols, s.rows = w, h
				s.screen.resizeKeepReady(w, h)
			}
			s.screenMu.Unlock()
		case streamData:
			s.screenMu.Lock()
			ready := false
			if !s.screenClosed {
				s.screen.write(f.data)
				ready = s.screen.ready
			}
			s.screenMu.Unlock()

			var credit [4]byte
			binary.LittleEndian.PutUint32(credit[:], uint32(len(f.data)))
			if err := s.sendFrame(wireFrame{channel: s.channel, kind: streamCredit, data: credit[:]}); err != nil {
				break loop
			}
			if !ready || discard {
				continue
			}
			if !started {
				s.mu.Lock()
				if s.aborted {
					s.mu.Unlock()
					discard = true
					continue
				}
				s.inFirstFn = true
				s.mu.Unlock()
				var aborted bool
				func() {
					defer func() {
						s.mu.Lock()
						s.inFirstFn = false
						aborted = s.aborted
						close(firstFnDone)
						s.mu.Unlock()
					}()
					s.emitSnapshot()
				}()
				if aborted {
					discard = true
					continue
				}
				select {
				case first <- nil:
					started = true
				case <-abortCh:
					discard = true
				}
			} else {
				s.emitSnapshot()
			}
		case streamClose:
			if reason := parseCloseReason(f.data); reason != "" {
				s.mu.Lock()
				s.reason = reason
				s.mu.Unlock()
			}
			break loop
		}
	}
	if !started {
		select {
		case first <- s.Err():
		case <-abortCh:
		}
	}
}

func parseCloseReason(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	var m struct {
		Reason string `json:"reason"`
	}
	if json.Unmarshal(data, &m) == nil && strings.TrimSpace(m.Reason) != "" {
		return strings.TrimSpace(m.Reason)
	}
	return ""
}

func (s *Control) writeLoop() {
	defer close(s.writeDone)
	for {
		select {
		case f := <-s.writes:
			if err := writeFrame(s.conn, f); err != nil {
				_ = s.conn.Close()
				return
			}
		case <-s.closing:
			_ = s.conn.SetWriteDeadline(time.Now().Add(200 * time.Millisecond))
			_ = writeFrame(s.conn, wireFrame{channel: s.channel, kind: streamClose})
			_ = s.conn.Close()
			return
		case <-s.done:
			_ = s.conn.Close()
			return
		}
	}
}

func (s *Control) sendFrame(f wireFrame) error {
	select {
	case <-s.done:
		return errors.New("herdr-core terminal control ended")
	case <-s.writeDone:
		return errors.New("herdr-core terminal control ended")
	case <-s.closing:
		return errors.New("herdr-core terminal control ended")
	default:
	}
	timer := time.NewTimer(2 * time.Second)
	defer timer.Stop()
	select {
	case s.writes <- f:
		return nil
	case <-s.done:
		return errors.New("herdr-core terminal control ended")
	case <-s.writeDone:
		return errors.New("herdr-core terminal control ended")
	case <-s.closing:
		return errors.New("herdr-core terminal control ended")
	case <-timer.C:
		return errors.New("herdr-core terminal control is not taking input")
	}
}

// Input sends raw terminal input bytes into the attached PTY.
func (s *Control) Input(text string) error {
	if text == "" {
		return nil
	}
	return s.sendFrame(wireFrame{channel: s.channel, kind: streamData, data: []byte(text)})
}

// Resize resizes the attached terminal to cols × rows and emits an updated redraw frame.
func (s *Control) Resize(cols, rows int) error {
	if !validGrid(cols, rows) || cols > 65535 || rows > 65535 {
		return fmt.Errorf("herdr-core: invalid resize %dx%d", cols, rows)
	}
	var dims [4]byte
	binary.LittleEndian.PutUint16(dims[:], uint16(cols))
	binary.LittleEndian.PutUint16(dims[2:], uint16(rows))
	if err := s.sendFrame(wireFrame{channel: s.channel, kind: streamResize, data: dims[:]}); err != nil {
		return err
	}
	s.emitMu.Lock()
	defer s.emitMu.Unlock()
	s.screenMu.Lock()
	if s.screenClosed {
		s.screenMu.Unlock()
		return errors.New("herdr-core terminal control ended")
	}
	s.cols, s.rows = cols, rows
	s.screen.resizeKeepReady(cols, rows)
	ready := s.screen.ready
	var frame host.Frame
	if ready {
		frame = host.Frame{
			Full:   true,
			Width:  s.screen.vt.Width(),
			Height: s.screen.vt.Height(),
			Data:   base64.StdEncoding.EncodeToString([]byte(s.screen.redraw())),
		}
	}
	s.screenMu.Unlock()
	if ready && s.fn != nil {
		s.seq++
		frame.Seq = s.seq
		s.fn(frame)
	}
	return nil
}

// Redraw emits a fresh full frame of the current emulated screen without resizing the PTY.
func (s *Control) Redraw() error {
	select {
	case <-s.done:
		return errors.New("herdr-core terminal control ended")
	default:
	}
	s.emitSnapshot()
	return nil
}

// Scroll sends mouse wheel (or alternate-scroll) sequences when the program accepts them.
func (s *Control) Scroll(lines int, up bool, column, row int) error {
	if lines <= 0 {
		return nil
	}
	steps := min(lines, maxWheel)
	s.screenMu.Lock()
	if s.screenClosed {
		s.screenMu.Unlock()
		return errors.New("herdr-core terminal control ended")
	}
	if column < 0 || row < 0 {
		column, row = s.cols/2, s.rows/2
	}
	seq := s.screen.scrollBytes(steps, up, column, row)
	s.screenMu.Unlock()
	if len(seq) == 0 {
		return nil
	}
	return s.sendFrame(wireFrame{channel: s.channel, kind: streamData, data: seq})
}

// Click sends a left mouse press and release at a 0-based screen cell when mouse reporting is active.
func (s *Control) Click(column, row int) error {
	for _, action := range []string{"down", "up"} {
		if err := s.Mouse(host.MouseEvent{Action: action, Button: "left", Column: column, Row: row}); err != nil {
			return err
		}
	}
	return nil
}

// Mouse forwards a mouse event when the program enabled mouse tracking; otherwise it drops it.
func (s *Control) Mouse(e host.MouseEvent) error {
	if !validMouseEvent(e) {
		return fmt.Errorf("terminal.mouse: invalid event %+v", e)
	}
	s.screenMu.Lock()
	if s.screenClosed {
		s.screenMu.Unlock()
		return errors.New("herdr-core terminal control ended")
	}
	seq := s.screen.mouseBytes(e)
	s.screenMu.Unlock()
	if len(seq) == 0 {
		return nil
	}
	return s.sendFrame(wireFrame{channel: s.channel, kind: streamData, data: seq})
}

func validMouseEvent(e host.MouseEvent) bool {
	switch e.Action {
	case "down", "up", "drag", "move":
	default:
		return false
	}
	switch e.Button {
	case "left", "middle", "right":
	default:
		return false
	}
	return e.Column >= 0 && e.Row >= 0 && e.Column < maxMouseCell && e.Row < maxMouseCell
}

// Done closes when the control stream has ended.
func (s *Control) Done() <-chan struct{} { return s.done }

// Err reports why the control stream ended.
func (s *Control) Err() error {
	s.mu.Lock()
	reason, readErr := s.reason, s.readErr
	s.mu.Unlock()
	if reason != "" {
		return fmt.Errorf("herdr-core terminal control: %s", reason)
	}
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, net.ErrClosed) {
		return fmt.Errorf("herdr-core terminal control: %w", readErr)
	}
	return errors.New("herdr-core terminal control: ended")
}

// Close detaches this viewer so herdr-core restores the remaining active viewer's size.
func (s *Control) Close() {
	s.once.Do(func() {
		close(s.closing)
		go func() {
			timer := time.NewTimer(time.Second)
			defer timer.Stop()
			select {
			case <-s.done:
			case <-timer.C:
				_ = s.conn.Close()
			}
		}()
	})
}
