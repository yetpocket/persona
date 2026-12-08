package herdrcore

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nwverse/persona/server/internal/host"
)

func listenTestHC(t *testing.T, handler func(net.Conn)) *Client {
	t.Helper()
	sock := filepath.Join(t.TempDir(), "hc.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				handler(c)
			}()
		}
	}()
	return &Client{Socket: sock}
}

func acceptFramedAttach(t *testing.T, c net.Conn, ch uint32, cols, rows int) (*bufio.Reader, map[string]any) {
	t.Helper()
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	r := bufio.NewReader(c)
	line, err := readLine(r, maxLine)
	if err != nil {
		t.Errorf("read hello: %v", err)
		return nil, nil
	}
	var helloReq map[string]any
	if err := json.Unmarshal(line, &helloReq); err != nil || helloReq["method"] != "hello" {
		t.Errorf("bad hello: %s", line)
		return nil, nil
	}
	_, _ = c.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{"framed":true,"features":["framed","attach","resize_notifications"]}}` + "\n"))
	f, err := readFrame(r)
	if err != nil {
		t.Errorf("read attach: %v", err)
		return nil, nil
	}
	var attachReq map[string]any
	if err := json.Unmarshal(f.data, &attachReq); err != nil {
		t.Errorf("bad attach json: %v", err)
		return nil, nil
	}
	reply, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0",
		"id":      2,
		"result": map[string]any{
			"channel":  ch,
			"terminal": map[string]any{"address": "t1", "cols": cols, "rows": rows},
		},
	})
	if err := writeFrame(c, wireFrame{channel: 0, kind: streamData, data: reply}); err != nil {
		t.Errorf("write attach reply: %v", err)
		return nil, nil
	}
	return r, attachReq["params"].(map[string]any)
}

func TestControlHandshakeInputResizeMouseClose(t *testing.T) {
	received := make(chan wireFrame, 64)
	disableMouse := make(chan struct{})
	sendPostResize := make(chan struct{})
	var attachParams map[string]any
	var paramsMu sync.Mutex

	client := listenTestHC(t, func(c net.Conn) {
		r, params := acceptFramedAttach(t, c, 9, 60, 20)
		if r == nil {
			return
		}
		paramsMu.Lock()
		attachParams = params
		paramsMu.Unlock()
		paint := []byte("\x18\x1b[2J\x1b[H\x1b[31mhello\x1b[0m\x1b[?1000;1002;1006h\x1b[?9001l")
		if err := writeFrame(c, wireFrame{channel: 9, kind: streamData, data: paint}); err != nil {
			return
		}
		go func() {
			<-disableMouse
			_ = writeFrame(c, wireFrame{channel: 9, kind: streamData, data: []byte("\x1b[?1000;1002;1006l\x1b[2;1Hplain")})
			<-sendPostResize
			_ = writeFrame(c, wireFrame{channel: 9, kind: streamData, data: []byte("\x1b[3;1Hafter-resize")})
		}()
		for {
			f, err := readFrame(r)
			if err != nil {
				return
			}
			received <- f
			if f.kind == streamClose {
				return
			}
		}
	})

	frames := make(chan host.Frame, 32)
	ctl, err := client.StartControl(context.Background(), "t1", 60, 20, func(f host.Frame) {
		frames <- f
	})
	if err != nil {
		t.Fatalf("StartControl: %v", err)
	}
	defer ctl.Close()

	paramsMu.Lock()
	gotParams := attachParams
	paramsMu.Unlock()
	if gotParams["observe"] != false || gotParams["history"] != float64(0) ||
		gotParams["cols"] != float64(60) || gotParams["rows"] != float64(20) {
		t.Fatalf("unexpected attach params: %+v", gotParams)
	}

	first := <-frames
	if !first.Full || first.Seq != 1 || first.Width != 60 || first.Height != 20 {
		t.Fatalf("first frame: %+v", first)
	}
	b, _ := base64.StdEncoding.DecodeString(first.Data)
	if !bytes.Contains(b, []byte("hello")) || !bytes.Contains(b, []byte("\x1b[31m")) {
		t.Fatalf("first frame content: %q", b)
	}

	// Next non-credit frames helper.
	nextFrame := func(wantKind byte) wireFrame {
		t.Helper()
		deadline := time.After(3 * time.Second)
		for {
			select {
			case f := <-received:
				if f.kind == streamCredit && wantKind != streamCredit {
					continue
				}
				if f.channel != 9 || f.kind != wantKind {
					t.Fatalf("got frame ch=%d kind=%d data=%q, want ch=9 kind=%d", f.channel, f.kind, f.data, wantKind)
				}
				return f
			case <-deadline:
				t.Fatalf("timed out waiting for frame kind %d", wantKind)
			}
		}
	}

	// Verify initial paint credit arrived.
	credit := nextFrame(streamCredit)
	if len(credit.data) != 4 || binary.LittleEndian.Uint32(credit.data) == 0 {
		t.Fatalf("unexpected credit: %x", credit.data)
	}

	// Input sends raw DATA bytes.
	if err := ctl.Input("echo hi\r"); err != nil {
		t.Fatalf("Input: %v", err)
	}
	if got := nextFrame(streamData); string(got.data) != "echo hi\r" {
		t.Fatalf("input data = %q, want %q", got.data, "echo hi\r")
	}

	// Mouse Click & Scroll while SGR mouse tracking (?1000;?1002;?1006) is enabled.
	if err := ctl.Click(5, 3); err != nil {
		t.Fatalf("Click: %v", err)
	}
	if got := nextFrame(streamData); string(got.data) != "\x1b[<0;6;4M" {
		t.Fatalf("click down = %q, want SGR press", got.data)
	}
	if got := nextFrame(streamData); string(got.data) != "\x1b[<0;6;4m" {
		t.Fatalf("click up = %q, want SGR release", got.data)
	}
	if err := ctl.Mouse(host.MouseEvent{Action: "drag", Button: "left", Column: 7, Row: 4, Modifiers: 1}); err != nil {
		t.Fatalf("Mouse drag: %v", err)
	}
	if got := nextFrame(streamData); string(got.data) != "\x1b[<36;8;5M" {
		t.Fatalf("drag = %q, want SGR shift+drag", got.data)
	}
	if err := ctl.Scroll(2, true, 4, 2); err != nil {
		t.Fatalf("Scroll: %v", err)
	}
	if got := nextFrame(streamData); string(got.data) != "\x1b[<64;5;3M\x1b[<64;5;3M" {
		t.Fatalf("scroll = %q, want 2x SGR wheel up", got.data)
	}

	// Disable mouse reporting and verify mouse/scroll events are silently dropped.
	close(disableMouse)
	for {
		f := <-frames
		d, _ := base64.StdEncoding.DecodeString(f.Data)
		if bytes.Contains(d, []byte("plain")) {
			break
		}
	}
	if err := ctl.Click(1, 1); err != nil {
		t.Fatalf("Click with mouse off: %v", err)
	}
	if err := ctl.Scroll(1, false, 1, 1); err != nil {
		t.Fatalf("Scroll with mouse off: %v", err)
	}

	// Resize sends RESIZE frame and immediately emits a resized full frame; live DATA continues emitting.
	if err := ctl.Resize(90, 30); err != nil {
		t.Fatalf("Resize: %v", err)
	}
	resFrame := nextFrame(streamResize)
	if len(resFrame.data) != 4 || binary.LittleEndian.Uint16(resFrame.data) != 90 || binary.LittleEndian.Uint16(resFrame.data[2:]) != 30 {
		t.Fatalf("resize payload = %x", resFrame.data)
	}
	resized := <-frames
	if resized.Width != 90 || resized.Height != 30 || !resized.Full {
		t.Fatalf("resized frame = %+v, want 90x30 full", resized)
	}
	close(sendPostResize)
	var afterResize host.Frame
	for {
		afterResize = <-frames
		d, _ := base64.StdEncoding.DecodeString(afterResize.Data)
		if bytes.Contains(d, []byte("after-resize")) {
			break
		}
	}
	if afterResize.Width != 90 || afterResize.Height != 30 {
		t.Fatalf("post-resize frame = %+v, want 90x30", afterResize)
	}

	// Redraw emits a fresh full frame with increasing Seq.
	prevSeq := afterResize.Seq
	if err := ctl.Redraw(); err != nil {
		t.Fatalf("Redraw: %v", err)
	}
	redrawn := <-frames
	if redrawn.Seq <= prevSeq || !redrawn.Full || redrawn.Width != 90 || redrawn.Height != 30 {
		t.Fatalf("redrawn = %+v (prev seq %d)", redrawn, prevSeq)
	}

	// Close sends CLOSE frame and finishes Done().
	ctl.Close()
	nextFrame(streamClose)
	select {
	case <-ctl.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("Done did not close after Close")
	}
}

func TestControlServerCloseReason(t *testing.T) {
	client := listenTestHC(t, func(c net.Conn) {
		r, _ := acceptFramedAttach(t, c, 4, 80, 24)
		if r == nil {
			return
		}
		_ = writeFrame(c, wireFrame{channel: 4, kind: streamData, data: []byte("\x18\x1b[Hok\x1b[?9001l")})
		_, _ = readFrame(r) // wait for credit
		_ = writeFrame(c, wireFrame{channel: 4, kind: streamClose, data: []byte(`{"reason":"exited"}`)})
	})
	ctl, err := client.StartControl(context.Background(), "t1", 80, 24, func(host.Frame) {})
	if err != nil {
		t.Fatalf("StartControl: %v", err)
	}
	select {
	case <-ctl.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("Done did not close on server CLOSE")
	}
	if err := ctl.Err(); err == nil || !strings.Contains(err.Error(), "exited") {
		t.Fatalf("Err = %v, want exited reason", err)
	}
}

func TestControlStartCancelNoLateCallback(t *testing.T) {
	client := listenTestHC(t, func(c net.Conn) {
		r, _ := acceptFramedAttach(t, c, 5, 80, 24)
		if r == nil {
			return
		}
		// Never send \x1b[?9001l; block until client disconnects.
		for {
			if _, err := readFrame(r); err != nil {
				return
			}
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	called := false
	_, err := client.StartControl(ctx, "t1", 80, 24, func(host.Frame) { called = true })
	if err == nil {
		t.Fatal("expected StartControl to fail on cancelled context")
	}
	if called {
		t.Fatal("fn invoked despite cancelled start")
	}
}

func TestControlX10MouseAndAltScroll(t *testing.T) {
	s := newObservedScreen(80, 24)
	defer s.close()
	// Plain shell: mouse and scroll dropped.
	if b := s.mouseBytes(host.MouseEvent{Action: "down", Button: "left", Column: 2, Row: 3}); len(b) != 0 {
		t.Fatalf("plain shell mouse = %q", b)
	}
	if b := s.scrollBytes(2, true, 2, 3); len(b) != 0 {
		t.Fatalf("plain shell scroll = %q", b)
	}
	// X10 (?9): down only, up dropped, out-of-range coord dropped.
	s.write([]byte("\x1b[?9h"))
	if b := s.mouseBytes(host.MouseEvent{Action: "down", Button: "left", Column: 2, Row: 3}); !bytes.Equal(b, []byte{0x1b, '[', 'M', 32, 35, 36}) {
		t.Fatalf("x10 down = %x", b)
	}
	if b := s.mouseBytes(host.MouseEvent{Action: "up", Button: "left", Column: 2, Row: 3}); len(b) != 0 {
		t.Fatalf("x10 up = %x, want empty", b)
	}
	if b := s.mouseBytes(host.MouseEvent{Action: "down", Button: "left", Column: 250, Row: 3}); len(b) != 0 {
		t.Fatalf("x10 out-of-range = %x, want empty", b)
	}
	// Normal (?1000) + Any-event (?1003) + SGR (?1006): move emits button 35 (MouseNone+motion).
	s.write([]byte("\x1b[?9l\x1b[?1003;1006h"))
	if b := s.mouseBytes(host.MouseEvent{Action: "move", Button: "left", Column: 10, Row: 5}); string(b) != "\x1b[<35;11;6M" {
		t.Fatalf("sgr move = %q", b)
	}
	// Full reset (\x1bc) clears mouse tracking.
	s.write([]byte("\x1bc"))
	if b := s.mouseBytes(host.MouseEvent{Action: "down", Button: "left", Column: 1, Row: 1}); len(b) != 0 {
		t.Fatalf("after RIS mouse = %q", b)
	}
	// Alternate screen + altScroll (?1007) sends Up/Down arrows.
	s.write([]byte("\x1b[?1049h\x1b[?1007h"))
	if b := s.scrollBytes(2, true, 1, 1); string(b) != "\x1b[A\x1b[A" {
		t.Fatalf("alt scroll up = %q", b)
	}
	if b := s.scrollBytes(1, false, 1, 1); string(b) != "\x1b[B" {
		t.Fatalf("alt scroll down = %q", b)
	}
}
