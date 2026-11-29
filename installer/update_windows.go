//go:build windows

package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

//go:embed ui/update.html
var updatePage string

// runUpdate is Z Setup in update mode (update.go): one window over the display Z's update screen was on, topmost,
// with no frame and no buttons, until the new Z is on the screen.
func runUpdate(u *UpdateArgs) {
	runtime.LockOSThread()
	workDir := filepath.Dir(u.Ready) // %TEMP%\ZSetup, where Z put this copy
	logf := func(format string, args ...any) { updateLog(workDir, fmt.Sprintf(format, args...)) }
	logf("update to %s", u.Version)

	// Limits before anything covers the screen (Audit-2 F1 on #58): the engine can hang while it starts (no timeout in
	// its embed loop), so the process itself ends if the page has not said it is up in time, or at the hard cap; when
	// the process ends, Windows takes its covers away. os.Exit works even when the window thread is stuck.
	var shown atomic.Bool
	time.AfterFunc(UpdateShownWait, func() {
		if !shown.Load() {
			logf("the screen did not come up in time: ending")
			os.Exit(0)
		}
	})
	time.AfterFunc(UpdateHardCap+5*time.Second, func() { os.Exit(0) })

	// every display covered first: the window engine shows the new window plain white while it starts (cover.go)
	coverDisplays(screenRect{u.X, u.Y, u.W, u.H}, u.Dark, logf)
	// and the page area starts in the screen's own color, never white (the engine reads this when it starts)
	os.Setenv("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", webviewBackground(u.Dark))
	defer os.Unsetenv("WEBVIEW2_DEFAULT_BACKGROUND_COLOR")

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		AutoFocus: true,
		DataPath:  filepath.Join(workDir, "WebView2"),
		WindowOptions: webview2.WindowOptions{
			Title:  "Z",
			Width:  uint(u.W),
			Height: uint(u.H),
			IconId: 1,
		},
	})
	if w == nil {
		logf("no WebView2: Z installs as before")
		return
	}
	hwnd := windows.HWND(uintptr(w.Window()))
	// the engine is up (its white start window stayed under the covers): above them now, painting dark until the page
	// draws, so a page that loads late never leaves the covers up without a screen (a covered page may not paint)
	coverDisplay(hwnd, u.X, u.Y, u.W, u.H)

	var once sync.Once
	var closing sync.Once
	closeWin := func() { closing.Do(func() { w.Dispatch(func() { w.Terminate() }) }) }
	// the covers' own life (cover.go, Audit-2 F1 on #56): coverMax at most, gone when late, all of Z Setup gone when Z is back
	dropCovers := func() { w.Dispatch(removeCovers) }
	time.AfterFunc(coverMax, dropCovers)
	go func() {
		back := backPath(u.Ready)
		for {
			if _, err := os.Stat(back); err == nil {
				logf("Z is back: closing")
				closeWin()
				return
			}
			time.Sleep(250 * time.Millisecond)
		}
	}()
	guardWindow(func(d time.Duration, f func()) { time.AfterFunc(d, f) }, shown.Load, func() {
		logf("closing by its own limit")
		closeWin()
	})
	// and if the window itself no longer answers, the program ends anyway (Audit-2 S2 on #49): set above, before the covers
	eval := func(js string) { w.Dispatch(func() { w.Eval(js) }) }
	// The page has drawn its first frame: tell Z (it then installs), and start following the install.
	must(w.Bind("zuShown", func() {
		once.Do(func() {
			shown.Store(true)
			if f, err := os.OpenFile(u.Ready, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600); err == nil {
				f.Close()
			} else {
				logf("could not tell Z: %v", err)
			}
			go func() {
				watch := &UpdateWatch{
					Version: u.Version,
					Sys:     winUpdateSys{},
					Now:     time.Now,
					Sleep:   time.Sleep,
					Report: func(s UpdateState) {
						if s.Phase == "late" {
							dropCovers()
						}
						b, _ := json.Marshal(s)
						eval("zu.state(" + string(b) + ")")
					},
					Log: func(s string) { logf("%s", s) },
				}
				watch.Run()
				closeWin()
			}()
		})
	}))
	init, _ := json.Marshal(map[string]any{"lang": u.Lang, "dark": u.Dark, "name": u.Name})
	w.Init("window.addEventListener('DOMContentLoaded',()=>zu.init(" + string(init) + "))")
	w.SetHtml(updatePage)
	w.Run()
	w.Destroy()
}

type winUpdateSys struct{}

func (winUpdateSys) InstalledExe(version string) string { exe, _ := findZ(version); return exe }
func (winUpdateSys) AnyZ() string                       { return findInstalledZ() }
func (winUpdateSys) WindowShown(exe string) bool        { return zWindowShown(exe) }

// InstallerRunning: a program runs from Z's updater's pending folder (%LOCALAPPDATA%\z-desktop-updater\pending,
// electron-updater's cache for the package name "z-desktop"), which is where the update's installer runs from.
func (winUpdateSys) InstallerRunning() bool {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		return false
	}
	pending := filepath.Join(base, "z-desktop-updater", "pending") + string(filepath.Separator)
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(snap)
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		img := processImage(e.ProcessID)
		if len(img) > len(pending) && strings.EqualFold(img[:len(pending)], pending) {
			return true
		}
	}
	return false
}

// Launch opens Z on its own, with no arguments (the "start with the computer" choice stays as it is).
func (winUpdateSys) Launch(exe string) error {
	cmd := exec.Command(exe)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.DETACHED_PROCESS}
	return cmd.Start()
}

const (
	hwndTopmost      = ^uintptr(0) // -1
	dwmwcpDoNotRound = 1
)

// coverDisplay: no frame, square corners, exactly the display's rectangle (screen pixels), above other windows and
// above the covers (the later topmost window is on top).
func coverDisplay(hwnd windows.HWND, x, y, w, h int) {
	h32 := uintptr(hwnd)
	procSetWindowLongPtrW.Call(h32, gwlStyle, uintptr(wsPopup|wsVisible))
	pref := uint32(dwmwcpDoNotRound)
	procDwmSetWindowAttrib.Call(h32, dwmwaCornerPref, uintptr(unsafe.Pointer(&pref)), 4)
	procSetWindowPos.Call(h32, hwndTopmost, uintptr(x), uintptr(y), uintptr(w), uintptr(h), swpFrameChanged|swpShowWindow)
}

// updateLog keeps the update's few lines in %TEMP%\ZSetup\setup.log, next to the normal runs'.
func updateLog(dir, line string) {
	path := filepath.Join(dir, "setup.log")
	if st, err := os.Stat(path); err == nil && st.Size() > 256<<10 {
		_ = os.Remove(path)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s update: %s\n", time.Now().Format(time.RFC3339), line)
}
