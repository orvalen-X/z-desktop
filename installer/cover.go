package main

// O 29.11: while Z Setup shows the update on the display Z's update screen was on, every other display is covered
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
