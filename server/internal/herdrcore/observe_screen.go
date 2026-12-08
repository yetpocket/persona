package herdrcore

import (
	"fmt"
	"io"
	"strings"

	"github.com/charmbracelet/x/ansi"
	"github.com/charmbracelet/x/vt"
	"github.com/nwverse/persona/server/internal/host"
)

// observedScreen emulates arbitrary PTY output once on the node. Mobile clients
// receive only SGR/text, clear and cursor positioning, as on classic herdr.
type observedScreen struct {
	vt          *vt.Emulator
	ready       bool
	drained     chan struct{}
	mouseX10    bool
	mouseNormal bool
	mouseButton bool
	mouseAny    bool
	mouseSGR    bool
	altScroll   bool
	filter      ptyStringFilter
}

const (
	ptyNormal uint8 = iota
	ptyEsc
	ptyOSC
	ptyOSCEsc
	ptyDCS
	ptyDCSEsc
	ptyIgnore // SOS / PM / APC: vt has no handlers and breaks on any byte >= 0x80 inside them
	ptyIgnoreEsc
)

// ptyStringFilter shields charmbracelet/x/ansi's parser from misinterpreting UTF-8
// continuation byte 0x9C (e.g. U+672C = E6 9C AC) as 8-bit C1 ST inside OSC/DCS strings,
// and drops SOS/PM/APC strings whose UTF-8 bytes would otherwise leak onto the grid.
type ptyStringFilter struct {
	state   uint8
	utf8Rem uint8
	buf     []byte
}

func (f *ptyStringFilter) stepUTF8(b byte) (isCont bool) {
	if f.utf8Rem > 0 && b >= 0x80 && b <= 0xBF {
		f.utf8Rem--
		return true
	}
	f.utf8Rem = 0
	switch {
	case b >= 0xC2 && b <= 0xDF:
		f.utf8Rem = 1
	case b >= 0xE0 && b <= 0xEF:
		f.utf8Rem = 2
	case b >= 0xF0 && b <= 0xF4:
		f.utf8Rem = 3
	}
	return false
}

func (f *ptyStringFilter) filter(in []byte) []byte {
	out := f.buf[:0]
	if cap(out) < len(in) {
		out = make([]byte, 0, len(in))
	}
	for _, b := range in {
		switch f.state {
		case ptyNormal:
			if b == 0x1b {
				f.state = ptyEsc
			} else {
				out = append(out, b)
			}
		case ptyEsc:
			switch b {
			case ']':
				f.state = ptyOSC
				f.utf8Rem = 0
				out = append(out, 0x1b, ']')
			case 'P':
				f.state = ptyDCS
				f.utf8Rem = 0
				out = append(out, 0x1b, 'P')
			case 'X', '^', '_':
				f.state = ptyIgnore
				f.utf8Rem = 0
			case 0x1b:
				out = append(out, 0x1b)
			default:
				f.state = ptyNormal
				out = append(out, 0x1b, b)
			}
		case ptyOSC:
			if b == 0x07 || b == 0x18 || b == 0x1a {
				f.state = ptyNormal
				f.utf8Rem = 0
				out = append(out, b)
			} else if b == 0x1b {
				f.state = ptyOSCEsc
				f.utf8Rem = 0
			} else if cont := f.stepUTF8(b); b == 0x9c {
				if !cont {
					f.state = ptyNormal
					out = append(out, b)
				}
			} else {
				out = append(out, b)
			}
		case ptyOSCEsc:
			switch b {
			case '\\':
				f.state = ptyNormal
				out = append(out, 0x1b, '\\')
			case ']':
				f.state = ptyOSC
				out = append(out, 0x1b, ']')
			case 'P':
				f.state = ptyDCS
				out = append(out, 0x1b, 'P')
			case 'X', '^', '_':
				f.state = ptyIgnore
				out = append(out, 0x1b, '\\')
			case 0x1b:
				out = append(out, 0x1b)
			default:
				f.state = ptyNormal
				out = append(out, 0x1b, b)
			}
		case ptyDCS:
			if b == 0x18 || b == 0x1a {
				f.state = ptyNormal
				f.utf8Rem = 0
				out = append(out, b)
			} else if b == 0x1b {
				f.state = ptyDCSEsc
				f.utf8Rem = 0
			} else if cont := f.stepUTF8(b); b == 0x9c {
				if !cont {
					f.state = ptyNormal
					out = append(out, b)
				}
			} else {
				out = append(out, b)
			}
		case ptyDCSEsc:
			switch b {
			case '\\':
				f.state = ptyNormal
				out = append(out, 0x1b, '\\')
			case ']':
				f.state = ptyOSC
				out = append(out, 0x1b, ']')
			case 'P':
				f.state = ptyDCS
				out = append(out, 0x1b, 'P')
			case 'X', '^', '_':
				f.state = ptyIgnore
				out = append(out, 0x1b, '\\')
			case 0x1b:
				out = append(out, 0x1b)
			default:
				f.state = ptyNormal
				out = append(out, 0x1b, b)
			}
		case ptyIgnore:
			if b == 0x18 || b == 0x1a {
				f.state = ptyNormal
				f.utf8Rem = 0
			} else if b == 0x1b {
				f.state = ptyIgnoreEsc
				f.utf8Rem = 0
			} else if cont := f.stepUTF8(b); b == 0x9c && !cont {
				f.state = ptyNormal
			}
		case ptyIgnoreEsc:
			switch b {
			case '\\':
				f.state = ptyNormal
			case ']':
				f.state = ptyOSC
				out = append(out, 0x1b, ']')
			case 'P':
				f.state = ptyDCS
				out = append(out, 0x1b, 'P')
			case 'X', '^', '_':
				f.state = ptyIgnore
			case 0x1b:
				// stay in ptyIgnoreEsc
			default:
				f.state = ptyNormal
				out = append(out, 0x1b, b)
			}
		}
	}
	f.buf = out
	return out
}

func validGrid(w, h int) bool { return w > 0 && h > 0 && w <= 4096 && h <= 4096 && w*h <= 1<<20 }

func newObservedScreen(w, h int) *observedScreen {
	s := &observedScreen{vt: vt.NewEmulator(w, h), drained: make(chan struct{})}
	// Queries can synchronously produce terminal replies. Drain them locally:
	// observers must never answer a query or count as typing at the computer.
	go func() { defer close(s.drained); _, _ = io.Copy(io.Discard, s.vt) }()
	s.vt.RegisterEscHandler(ansi.Command(0, 0, 'c'), func() bool {
		s.resetModes()
		return false
	})
	for _, final := range []byte{'h', 'l'} {
		set := final == 'h'
		s.vt.RegisterCsiHandler(ansi.Command('?', 0, final), func(params ansi.Params) bool {
			sole9001 := len(params) == 1
			saw9001 := false
			params.ForEach(0, func(_ int, mode int, _ bool) {
				switch mode {
				case 9001:
					// herdr-core's first_paint appends the Win32 input-mode state AFTER
					// the complete grid. This also works when the paint spans DATA chunks.
					s.ready = true
					saw9001 = true
				case 9:
					s.mouseX10 = set
				case 1000:
					s.mouseNormal = set
				case 1002:
					s.mouseButton = set
				case 1003:
					s.mouseAny = set
				case 1006:
					s.mouseSGR = set
				case 1007:
					s.altScroll = set
				}
			})
			return sole9001 && saw9001
		})
	}
	return s
}

func (s *observedScreen) resetModes() {
	s.mouseX10 = false
	s.mouseNormal = false
	s.mouseButton = false
	s.mouseAny = false
	s.mouseSGR = false
	s.altScroll = false
}

func (s *observedScreen) close() { _ = s.vt.Close(); <-s.drained }
func (s *observedScreen) write(b []byte) {
	if filtered := s.filter.filter(b); len(filtered) > 0 {
		_, _ = s.vt.Write(filtered)
	}
}
func (s *observedScreen) resize(w, h int)          { s.ready = false; s.vt.Resize(w, h) }
func (s *observedScreen) resizeKeepReady(w, h int) { s.vt.Resize(w, h) }
func (s *observedScreen) ansi() string {
	return strings.ReplaceAll(strings.TrimRight(s.vt.Render(), "\n"), "\n", "\r\n") + "\x1b[0m"
}

func (s *observedScreen) redraw() string {
	p := s.vt.CursorPosition()
	visibility := "\x1b[?25h"
	if s.vt.CursorHidden() {
		visibility = "\x1b[?25l"
	}
	return "\x1b[0m\x1b[2J\x1b[H" + s.ansi() + fmt.Sprintf("\x1b[%d;%dH", p.Y+1, p.X+1) + visibility
}

func (s *observedScreen) mouseTracking() bool {
	return s.mouseX10 || s.mouseNormal || s.mouseButton || s.mouseAny
}

func (s *observedScreen) encodeMouse(b byte, x, y int, release bool) []byte {
	if s.mouseSGR {
		return []byte(ansi.MouseSgr(b, x, y, release))
	}
	// X10 encoding packs (coord + 33) into a single byte; drop out-of-range coordinates.
	if x < 0 || y < 0 || x > 222 || y > 222 {
		return nil
	}
	return []byte{0x1b, '[', 'M', b + 32, byte(x + 33), byte(y + 33)}
}

// mouseBytes encodes a mouse event in the mode the foreground program enabled, or nil when mouse reporting is off.
func (s *observedScreen) mouseBytes(e host.MouseEvent) []byte {
	if !s.mouseTracking() {
		return nil
	}
	switch e.Action {
	case "move":
		if !s.mouseAny {
			return nil
		}
	case "drag":
		if !s.mouseButton && !s.mouseAny {
			return nil
		}
	case "up":
		if !s.mouseNormal && !s.mouseButton && !s.mouseAny {
			return nil // X10 (?9) reports button press only
		}
	case "down":
	default:
		return nil
	}
	var btn ansi.MouseButton
	switch e.Button {
	case "left":
		btn = ansi.MouseLeft
	case "middle":
		btn = ansi.MouseMiddle
	case "right":
		btn = ansi.MouseRight
	default:
		return nil
	}
	shift := e.Modifiers&1 != 0
	ctrl := e.Modifiers&2 != 0
	alt := e.Modifiers&4 != 0
	motion := e.Action == "drag" || e.Action == "move"
	release := e.Action == "up"
	if e.Action == "move" || (release && !s.mouseSGR) {
		btn = ansi.MouseNone
	}
	b := ansi.EncodeMouseButton(btn, motion, shift, alt, ctrl)
	if b == 0xff {
		return nil
	}
	return s.encodeMouse(b, e.Column, e.Row, release)
}

// scrollBytes encodes wheel steps when the program takes mouse or alternate-scroll input, or nil otherwise.
func (s *observedScreen) scrollBytes(lines int, up bool, column, row int) []byte {
	if lines <= 0 {
		return nil
	}
	if s.mouseTracking() {
		btn := ansi.MouseWheelDown
		if up {
			btn = ansi.MouseWheelUp
		}
		b := ansi.EncodeMouseButton(btn, false, false, false, false)
		one := s.encodeMouse(b, column, row, false)
		if len(one) == 0 {
			return nil
		}
		out := make([]byte, 0, len(one)*lines)
		for range lines {
			out = append(out, one...)
		}
		return out
	}
	if s.altScroll && s.vt.IsAltScreen() {
		seq := "\x1b[B"
		if up {
			seq = "\x1b[A"
		}
		return []byte(strings.Repeat(seq, lines))
	}
	return nil
}
