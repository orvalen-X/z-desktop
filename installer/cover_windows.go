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
	procRegisterClassExW    = user32.NewProc("RegisterClassExW")
	procCreateWindowExW     = user32.NewProc("CreateWindowExW")
	procDefWindowProcW      = user32.NewProc("DefWindowProcW")
	procEnumDisplayMonitors = user32.NewProc("EnumDisplayMonitors")
	procGetModuleHandleW    = kernel32.NewProc("GetModuleHandleW")
	procDestroyWindow       = user32.NewProc("DestroyWindow")
	procLoadCursorW         = user32.NewProc("LoadCursorW")
	procDeleteObject        = gdi32.NewProc("DeleteObject")
	covers                  []uintptr
	coverBrush              uintptr
	coverProc               = syscall.NewCallback(coverWndProc)
	coverMonitors           []screenRect
	coverMonitorCb          = syscall.NewCallback(func(_, _ uintptr, r *[4]int32, _ uintptr) uintptr {
		coverMonitors = append(coverMonitors, screenRect{int(r[0]), int(r[1]), int(r[2] - r[0]), int(r[3] - r[1])})
		return 1
	})
)

const (
	wsExTopmost     = 0x00000008
	wsExToolWindow  = 0x00000080
	wsExNoActivate  = 0x08000000
	swpNoActivate   = 0x0010
	wmMouseActivate = 0x0021
	maNoActivate    = 3
	idcArrow        = 32512
)

type wndClassEx struct {
	Size       uint32
	Style      uint32
	WndProc    uintptr
	ClsExtra   int32
	WndExtra   int32
	Instance   uintptr
	Icon       uintptr
	Cursor     uintptr
	Background uintptr
	MenuName   *uint16
	ClassName  *uint16
	IconSm     uintptr
}

func coverWndProc(hwnd, msg, wp, lp uintptr) uintptr {
	if msg == wmMouseActivate {
		return maNoActivate // a click on a cover never takes the focus
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, msg, wp, lp)
	return r
}

// coverOtherDisplays puts a plain window, topmost and never focused, over every display but the update's (cover.go).
// It runs on the window thread before the page loads, so the covers are up before Z is told it may close.
func coverOtherDisplays(main screenRect, dark bool, logf func(string, ...any)) {
	coverMonitors = nil
	procEnumDisplayMonitors.Call(0, 0, coverMonitorCb, 0)
	others := othersToCover(coverMonitors, main)
	if len(others) == 0 {
		return
	}
	inst, _, _ := procGetModuleHandleW.Call(0)
	brush, _, _ := procCreateSolidBrush.Call(uintptr(coverColor(dark)))
	coverBrush = brush
	cursor, _, _ := procLoadCursorW.Call(0, idcArrow) // the normal pointer over a cover (Closure-old C2 on #56)
	name, _ := windows.UTF16PtrFromString("ZSetupCover")
	wc := wndClassEx{WndProc: coverProc, Instance: inst, Cursor: cursor, Background: brush, ClassName: name}
	wc.Size = uint32(unsafe.Sizeof(wc))
	if atom, _, err := procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc))); atom == 0 {
		logf("covers: no window class: %v", err)
		return
	}
	for _, d := range others {
		h, _, err := procCreateWindowExW.Call(wsExTopmost|wsExToolWindow|wsExNoActivate, uintptr(unsafe.Pointer(name)), 0,
			wsPopup|wsVisible, uintptr(d.X), uintptr(d.Y), uintptr(d.W), uintptr(d.H), 0, 0, inst, 0)
		if h == 0 {
			logf("covers: a display stays uncovered: %v", err)
			continue
		}
		procSetWindowPos.Call(h, hwndTopmost, uintptr(d.X), uintptr(d.Y), uintptr(d.W), uintptr(d.H), swpNoActivate|swpShowWindow)
		covers = append(covers, h)
	}
	logf("covered %d other display(s)", len(others))
}

// removeCovers takes the covers off the screen; on the window thread (w.Dispatch). Safe to call more than once.
func removeCovers() {
	for _, h := range covers {
		procDestroyWindow.Call(h)
	}
	if len(covers) > 0 {
		covers = nil
		if coverBrush != 0 {
			procDeleteObject.Call(coverBrush)
			coverBrush = 0
		}
	}
}
