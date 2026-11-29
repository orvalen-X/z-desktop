package main

import (
	"path/filepath"
	"strings"
	"time"
)

// O 29.11: while Z Setup shows the update on the display Z's update screen was on, every display is covered
// too, in the screen's own dark (or light) color, so nothing behind it (Z leaving, the desktop, another app) shows
// there for a moment. The covers are plain windows painted by Windows itself, with no web page to load first.

// screenRect is a display's rectangle in screen pixels.
type screenRect struct{ X, Y, W, H int }

// overlap is the area two rectangles share.
func overlap(a, b screenRect) int {
	x1, y1 := max(a.X, b.X), max(a.Y, b.Y)
	x2, y2 := min(a.X+a.W, b.X+b.W), min(a.Y+a.H, b.Y+b.H)
	if x2 <= x1 || y2 <= y1 {
		return 0
	}
	return (x2 - x1) * (y2 - y1)
}

// toCover (O 29.11, the recording): every display, the update's own first. The window engine shows Z Setup's window
// as a plain white framed window while it starts (about a second, before the page exists); under the covers, which
// are up before it, nothing of that shows. Z Setup's window comes above them only once its page has drawn.
func toCover(displays []screenRect, main screenRect) []screenRect {
	return append([]screenRect{main}, othersToCover(displays, main)...)
}

// othersToCover: the displays to cover, all but the one the update shows on (the display that shares most of its
// area with it). A display that is mostly under the update window already needs no cover.
func othersToCover(displays []screenRect, main screenRect) []screenRect {
	var out []screenRect
	for _, d := range displays {
		if d.W <= 0 || d.H <= 0 || d.W > 20000 || d.H > 20000 {
			continue
		}
		if 2*overlap(d, main) >= d.W*d.H {
			continue
		}
		out = append(out, d)
	}
	return out
}

// coverColor is the screen's outer color as a Windows COLORREF (0x00BBGGRR): #0a0a0c dark, #e7e7ea light (ui/update.html).
func coverColor(dark bool) uint32 {
	if dark {
		return 0x0C0A0A
	}
	return 0xEAE7E7
}

// The covers have a life of their own (Audit-2 F1 on #56): they go at the latest coverMax after they are up, when the
// update says it is late, or at once when Z says it is back (the install did not start, main.js hideForInstall).
const coverMax = 60 * time.Second

// backPath is the file Z leaves when it comes back on its own: next to the "ready" file, back-<Z's pid>. Z Setup then
// closes, covers and all, so nothing stays over Z.
func backPath(ready string) string {
	return filepath.Join(filepath.Dir(ready), "back-"+strings.TrimPrefix(filepath.Base(ready), "ready-"))
}

// webviewBackground: the page area's color before the page draws, as the window engine reads it (ARGB hex).
func webviewBackground(dark bool) string {
	if dark {
		return "FF0A0A0C"
	}
	return "FFE7E7EA"
}
