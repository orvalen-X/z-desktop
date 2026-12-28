//go:build windows

package main

import (
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	gdi32                   = windows.NewLazySystemDLL("gdi32.dll")
	kernel32                = windows.NewLazySystemDLL("kernel32.dll")
	procCreateSolidBrush    = gdi32.NewProc("CreateSolidBrush")
	procSetWindowsHookExW   = user32.NewProc("SetWindowsHookExW")
	procUnhookWindowsHookEx = user32.NewProc("UnhookWindowsHookEx")
	procCallNextHookEx      = user32.NewProc("CallNextHookEx")
	procSetClassLongPtrW    = user32.NewProc("SetClassLongPtrW")
	procRedrawWindow        = user32.NewProc("RedrawWindow")
	procGetCurrentThreadId  = kernel32.NewProc("GetCurrentThreadId")
	startHook               uintptr
	startAt                 [4]int32 // x, y, width, height
	startDone               bool
	startHookProc           = syscall.NewCallback(startHookFn)
)

const (
	whCbt             = 5
	hcbtCreateWnd     = 3
	gclpHbrBackground = ^uintptr(9) // -10
	rdwInvalidate     = 0x0001
	rdwErase          = 0x0004
	rdwAllChildren    = 0x0080
	rdwUpdateNow      = 0x0100
	smXVirtualScreen  = 76
	smYVirtualScreen  = 77
	smCxVirtualScreen = 78
	smCyVirtualScreen = 79
)

// createStruct is CREATESTRUCTW; cbtCreateWnd is CBT_CREATEWNDW (what the hook gets for a window being made).
type createStruct struct {
	CreateParams uintptr
	Instance     uintptr
	Menu         uintptr
	Parent       uintptr
	Cy, Cx, Y, X int32
	Style        int32
	Name, Class  uintptr
	ExStyle      uint32
}

type cbtCreateWnd struct {
	Cs          *createStruct
	InsertAfter uintptr
}

// startHookFn: Windows asks it before each window of this thread is made; the engine's window is moved away from
// every display before it exists (Windows uses the changed position), so it is never seen while the engine starts.
func startHookFn(code int32, wp, lp uintptr) uintptr {
	if code == hcbtCreateWnd && !startDone {
		if c := (*cbtCreateWnd)(*(*unsafe.Pointer)(unsafe.Pointer(&lp))); c != nil && c.Cs != nil && isEngineWindow(c.Cs.Parent, uint32(c.Cs.Style)) {
			// the size too, so the whole window is where the position says (Closure-old S1 on #59)
			c.Cs.X, c.Cs.Y, c.Cs.Cx, c.Cs.Cy = startAt[0], startAt[1], startAt[2], startAt[3]
			startDone = true
		}
	}
	r, _, _ := procCallNextHookEx.Call(0, uintptr(code), wp, lp)
	return r
}

// startAway: the next engine window made on this thread (the window thread, locked) starts away from every display.
// The returned function ends it; call it once the window exists.
func startAway(w, h int, logf func(string, ...any)) func() {
	vx, _, _ := procGetSystemMetrics.Call(smXVirtualScreen)
	vy, _, _ := procGetSystemMetrics.Call(smYVirtualScreen)
	vw, _, _ := procGetSystemMetrics.Call(smCxVirtualScreen)
	vh, _, _ := procGetSystemMetrics.Call(smCyVirtualScreen)
	x, y := awayFrom(screenRect{int(int32(vx)), int(int32(vy)), int(int32(vw)), int(int32(vh))}, w)
	startAt = [4]int32{int32(x), int32(y), int32(w), int32(h)}
	startDone = false
	tid, _, _ := procGetCurrentThreadId.Call()
	hook, _, err := procSetWindowsHookExW.Call(whCbt, startHookProc, 0, tid)
	if hook == 0 {
		logf("could not start the window away: %v", err)
		return func() {}
	}
	startHook = hook
	return func() {
		if startHook != 0 {
			procUnhookWindowsHookEx.Call(startHook)
			startHook = 0
		}
		if !startDone {
			logf("the window was not started away")
		}
	}
}

// placeWindow brings the engine's window from away to the update's display: no frame, square corners, exactly the
// display's rectangle (screen pixels), above other windows, painting the screen's own color under the page.
// round: keep the system's rounded corners (a product's normal window, product.go Round); else square (a display).
func placeWindow(hwnd windows.HWND, r screenRect, dark, round bool) {
	h32 := uintptr(hwnd)
	if brush, _, _ := procCreateSolidBrush.Call(uintptr(screenColor(dark))); brush != 0 {
		procSetClassLongPtrW.Call(h32, gclpHbrBackground, brush) // the window's life; Windows frees it with the process
	}
	procSetWindowLongPtrW.Call(h32, gwlStyle, uintptr(wsPopup|wsVisible))
	if !round {
		pref := uint32(dwmwcpDoNotRound)
		procDwmSetWindowAttrib.Call(h32, dwmwaCornerPref, uintptr(unsafe.Pointer(&pref)), 4)
	}
	procSetWindowPos.Call(h32, hwndTopmost, uintptr(r.X), uintptr(r.Y), uintptr(r.W), uintptr(r.H), swpFrameChanged|swpShowWindow)
	procRedrawWindow.Call(h32, 0, 0, rdwInvalidate|rdwErase|rdwAllChildren|rdwUpdateNow)
}
