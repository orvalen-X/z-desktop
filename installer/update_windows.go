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

	// Limits first (Audit-2 F1 on #58): the engine can hang while it starts (no timeout in its embed loop), so the
	// process itself ends if the page has not said it is up in time, or at the hard cap. os.Exit works even when the
	// window thread is stuck.
	var shown atomic.Bool
	time.AfterFunc(UpdateShownWait, func() {
		if !shown.Load() {
			logf("the screen did not come up in time: ending")
			dropHold(workDir)
			os.Exit(0)
		}
	})
	time.AfterFunc(UpdateHardCap+5*time.Second, func() { dropHold(workDir); os.Exit(0) })
	// whatever way this ends, the new Z never waits for a screen that is gone (minshow.go)
	defer dropHold(workDir)

	// the engine's window starts away from every display: the engine shows it plain white while it starts (start.go)
	endAway := startAway(u.W, u.H, logf)
	// and the page area starts in the screen's own color, never white (the engine reads this when it starts)
	os.Setenv("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", webviewBackground(u.Dark))
	// and it keeps drawing while Z's window is still over it, so it is there the moment Z goes (start.go webviewArgs)
	os.Setenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", webviewArgs())

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		AutoFocus: true,
		DataPath:  filepath.Join(workDir, "WebView2"),
		WindowOptions: webview2.WindowOptions{
			Title:  prod.Name,
			Width:  uint(u.W),
			Height: uint(u.H),
			IconId: 1,
		},
	})
	endAway()
	// read when the engine started: gone now, so Z and whatever it opens never inherit them (Audit-2 NIT on #65)
	os.Unsetenv("WEBVIEW2_DEFAULT_BACKGROUND_COLOR")
	os.Unsetenv("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
	if w == nil {
		logf("no WebView2: Z installs as before")
		return
	}
	hwnd := windows.HWND(uintptr(w.Window()))
	// the engine is up (its white start was away from every display): on the update's display now, in the screen's
	// own color until the page draws
	placeWindow(hwnd, screenRect{u.X, u.Y, u.W, u.H}, u.Dark, prod.Round)

	var once sync.Once
	var closing sync.Once
	closeWin := func() { closing.Do(func() { w.Dispatch(func() { w.Terminate() }) }) }
	// Z came back on its own (the install did not start, main.js hideForInstall): Z Setup closes, never over Z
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
	// and if the window itself no longer answers, the program ends anyway (Audit-2 S2 on #49): set above, first
	eval := func(js string) { w.Dispatch(func() { w.Eval(js) }) }
	// The page has drawn its first frame: tell Z (it then installs), and start following the install.
	must(w.Bind("zuShown", func() {
		once.Do(func() {
			shown.Store(true)
			// the screen is up: from now on the new Z waits for it (at least MinShow, minshow.go); before "ready", so
			// before Z installs
			if err := writeHold(workDir, os.Getpid()); err != nil {
				logf("could not tell the new Z to wait: %v", err)
			}
			if f, err := os.OpenFile(u.Ready, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600); err == nil {
				f.Close()
			} else {
				logf("could not tell Z: %v", err)
			}
			go func() {
				watch := &UpdateWatch{
					Version: u.Version,
					Sys:     winUpdateSys{dir: workDir},
					Min:     prod.UpdateMin, // Z: MinShow; Babi: none (O 28.12)
					Release: func() { dropHold(workDir) },
					Now:     time.Now,
					Sleep:   time.Sleep,
					Report: func(s UpdateState) {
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
	// the page's product before its first script, so its first frame is already the product's (as main_windows.go)
	if prod.ID != "z" {
		w.Init("window.zsProduct=" + jsString(prod.ID))
	}
	w.Init("window.addEventListener('DOMContentLoaded',()=>zu.init(" + string(init) + "))")
	w.SetHtml(updatePage)
	w.Run()
	w.Destroy()
}

type winUpdateSys struct{ dir string }

func (winUpdateSys) InstalledExe(version string) string { exe, _ := findZ(version); return exe }
func (s winUpdateSys) ZWaiting() bool                   { return zWaiting(s.dir) }
func (s winUpdateSys) ZBooted() bool                    { return zBooted(s.dir) }
func (winUpdateSys) AnyZ() string                       { return findInstalledZ() }
func (winUpdateSys) WindowShown(exe string) bool        { return zWindowShown(exe) }

// InstallerRunning: a program runs from the app's updater's pending folder (%LOCALAPPDATA%\<UpdaterDir>\pending,
// electron-updater's cache: z-desktop-updater for Z, babi-desktop-updater for Babi), where the update's installer runs.
func (winUpdateSys) InstallerRunning() bool {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		return false
	}
	pending := filepath.Join(base, prod.UpdaterDir, "pending") + string(filepath.Separator)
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
