package main

import (
	"path/filepath"
	"strings"
)

// O 29.11 (the recordings): the window engine shows Z Setup's window as a plain white framed window while it starts
// (about a second, before the page exists). Z Setup's window is therefore made away from every display, where nothing
// of it can be seen, and comes to the update's display only once the engine is up and paints in the screen's own
// color. No other display is touched (O 29.11: the other screens have no reason to change).

// screenRect is a rectangle in screen pixels.
type screenRect struct{ X, Y, W, H int }

// awayFrom is where a w×h window can start without being seen: left of the whole desktop (all displays together,
// virtual), at its top. Windows keeps a window made there where it was made.
func awayFrom(virtual screenRect, w int) (x, y int) {
	return virtual.X - w - 100, virtual.Y
}

// isEngineWindow: the window the engine makes for Z Setup (go-webview2 CreateWithOptions): a top-level window with
// the standard frame (WS_OVERLAPPEDWINDOW). Nothing else Z Setup makes on its window thread looks like that.
func isEngineWindow(parent uintptr, style uint32) bool {
	return parent == 0 && style&wsOverlappedWindow == wsOverlappedWindow
}

const wsOverlappedWindow = 0x00CF0000

// screenColor is the screen's outer color as a Windows COLORREF (0x00BBGGRR): #0a0a0c dark, #e7e7ea light
// (ui/update.html). The window paints it under the page, so even a moment before the page draws is not white.
func screenColor(dark bool) uint32 {
	if dark {
		return 0x0C0A0A
	}
	return 0xEAE7E7
}

// backPath is the file Z leaves when it comes back on its own: next to the "ready" file, back-<Z's pid>. Z Setup then
// closes, so nothing stays over Z.
func backPath(ready string) string {
	return filepath.Join(filepath.Dir(ready), "back-"+strings.TrimPrefix(filepath.Base(ready), "ready-"))
}

// webviewArgs: the engine keeps drawing the page while another window covers this one. The update screen comes up
// under Z's own (Z hides only once this screen says it is up); a covered page is hidden by the engine and its picture
// dropped, so when Z went the window showed the plain color above for most of a second before the page drew again
// (O's recording of 0.4.23→0.4.24, 29.11). With this the page is already drawn when Z goes.
func webviewArgs() string {
	return "--disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows"
}

// webviewBackground: the page area's color before the page draws, as the window engine reads it (ARGB hex).
func webviewBackground(dark bool) string {
	if dark {
		return "FF0A0A0C"
	}
	return "FFE7E7EA"
}
