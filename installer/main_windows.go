//go:build windows

package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	webview2 "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

//go:embed ui/index.html
var page string

// The window of sketch 2, in CSS pixels; scaled to the screen's DPI.
const winW, winH = 900, 560

type app struct {
	w         webview2.WebView
	hwnd      windows.HWND
	workDir   string
	lang      string
	mu        sync.Mutex
	cancel    context.CancelFunc
	running   bool
	autostart bool
	quitting  bool
	started   time.Time // the install began (the minimum counts from here, minshow.go)
	padding   string    // Z is installed and the screen waits out the minimum: Z.exe, opened at once if closed now
}

func main() {
	// Z hands an update's screen over with --update (update.go); bad arguments do nothing, and Z installs as before.
	// Every product with Updates hands its updates over (product.go): Z and Babi (O 28.12).
	if u, err := ParseUpdateArgs(os.Args[1:], exeDir()); prod.Updates && (u != nil || err != nil) {
		if err == nil {
			runUpdate(u)
		}
		return
	}
	runtime.LockOSThread()
	a := &app{workDir: filepath.Join(os.TempDir(), prod.WorkDir)}
	langs, _ := windows.GetUserPreferredUILanguages(windows.MUI_LANGUAGE_NAME)
	a.lang = pickLang(langs)
	_ = os.MkdirAll(a.workDir, 0o700)

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		AutoFocus: true,
		// Keep the browser's own files out of the Downloads folder.
		DataPath: filepath.Join(a.workDir, "WebView2"),
		WindowOptions: webview2.WindowOptions{
			Title:  prod.Name,
			Width:  winW,
			Height: winH,
			IconId: 1,
			Center: true,
		},
	})
	if w == nil {
		noWebView(a.lang)
		return
	}
	a.w = w
	a.hwnd = windows.HWND(uintptr(w.Window()))
	shapeWindow(a.hwnd, winW, winH)

	must(w.Bind("zsStart", a.start))
	must(w.Bind("zsRetry", a.start))
	must(w.Bind("zsRepair", a.start))
	must(w.Bind("zsCancel", a.cancelAndClose))
	must(w.Bind("zsClose", a.close))
	must(w.Bind("zsMin", func() { minimize(a.hwnd) }))
	must(w.Bind("zsDrag", func() { dragWindow(a.hwnd) }))
	must(w.Bind("zsAutostart", func(on bool) { a.mu.Lock(); a.autostart = on; a.mu.Unlock() }))
	must(w.Bind("zsOpen", a.openInstalled))
	must(w.Bind("zsCheck", a.checkUpdate))

	installed := findInstalledZ() != ""
	init, _ := json.Marshal(map[string]any{"lang": a.lang, "installed": installed, "have": installedZVersion(), "autostart": false})
	// The page's product, set before its first script (its head marks the root, so the first paint is already Babi's).
	if prod.ID != "z" {
		w.Init("window.zsProduct=" + jsString(prod.ID))
	}
	// zs.init runs once the page is ready; the page then asks to start (or shows "already installed").
	w.Init("window.addEventListener('DOMContentLoaded',()=>zs.init(" + string(init) + "))")
	w.SetHtml(page)
	w.Run()
	w.Destroy()
}

// exeDir is the folder this program runs from ("" if unknown).
func exeDir() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	return filepath.Dir(exe)
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func (a *app) eval(js string) {
	a.w.Dispatch(func() { a.w.Eval(js) })
}

func (a *app) progress(p Progress) {
	// O 29.11: at least the product's minimum on the screen (Z: MinShow); the bar and "ready" never run ahead of it
	a.mu.Lock()
	el := time.Since(a.started)
	a.mu.Unlock()
	if p.Phase == PhaseReady && el < prod.FirstMin {
		p.Phase = PhaseInstall
	}
	p.P = capByTime(p.P, el, prod.FirstMin, 0)
	b, _ := json.Marshal(p)
	a.eval("zs.progress(" + string(b) + ")")
}

// start runs the whole flow in the background; a second call while running does nothing.
func (a *app) start() {
	a.mu.Lock()
	if a.running {
		a.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	a.cancel, a.running, a.started = cancel, true, time.Now()
	a.mu.Unlock()

	go func() {
		defer func() {
			a.mu.Lock()
			a.running = false
			a.mu.Unlock()
		}()
		fl := &Flow{
			Client:  NewClient(),
			Latest:  releaseLatest,
			WorkDir: filepath.Join(a.workDir, "dl"),
			Sys:     &winSys{onTick: a.progress, log: a.logf},
			Report:  a.progress,
			Now:     time.Now,
			OnTag:   func(tag string) { a.eval("zs.version(" + jsString(tag) + ")") },
		}
		err := fl.Run(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			a.logf("failed: %v", err)
		}
		var f *Failure
		if errors.As(err, &f) {
			a.eval("zs.fail(" + jsString(f.Kind) + "," + jsString(short(f.Err.Error())) + ")")
			return
		}
		if err != nil {
			a.eval("zs.fail('bad'," + jsString(short(err.Error())) + ")")
			return
		}
		a.finish()
	}()
}

// finish opens Z with the person's "start with the computer" choice, keeps the "ready" screen up until Z's own
// window is on the screen (so there is no empty moment in between), then closes Z Setup.
func (a *app) finish() {
	a.mu.Lock()
	on := a.autostart
	started := a.started
	a.mu.Unlock()
	exe := waitForInstalledZ(10 * time.Second)
	// installed: the screen stays until the minimum is over, the bar filling with the time (O 29.11); closed
	// meanwhile, Z still opens (cancelAndClose, Audit-2 NIT on #61)
	if exe != "" {
		a.mu.Lock()
		a.padding = exe
		a.mu.Unlock()
	}
	for time.Since(started) < prod.FirstMin {
		a.progress(Progress{Phase: PhaseInstall, P: 1})
		time.Sleep(250 * time.Millisecond)
	}
	a.mu.Lock()
	gone := a.quitting
	a.padding = ""
	a.mu.Unlock()
	if gone {
		return
	}
	a.eval("zs.ready()")
	if exe == "" {
		// The screen just said Z opens by itself: say it didn't, and offer to try again, instead of closing.
		a.logf("installed, but %s was not found", prod.Exe)
		a.eval("zs.fail('inst'," + jsString(prod.Exe+" not found") + ")")
		return
	}
	if err := launchZ(exe, on); err != nil {
		a.logf("could not open Z: %v", err)
		a.eval("zs.fail('inst'," + jsString(short(err.Error())) + ")")
		return
	}
	if !waitForZWindow(exe, 60*time.Second) {
		a.logf("Z started, but its window did not appear within 60s")
	} else {
		a.logf("Z is open")
	}
	a.eval("zs.bye()")
	time.Sleep(600 * time.Millisecond) // Z's window is drawn; ours fades out over it
	a.close()
}

// checkUpdate (Z already installed): asks which release is the newest, for the window's corner and, when it is
// newer than the installed one, the "new version" screen. Offline or unclear: the "already here" screen stays.
func (a *app) checkUpdate() {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		fl := &Flow{Client: NewClient(), Latest: releaseLatest}
		if err := fl.ResolveLatest(ctx); err != nil || fl.Tag == "" {
			a.logf("update check: %v", err)
			return
		}
		have := installedZVersion()
		a.logf("installed %s, newest %s", have, fl.Tag)
		a.eval("zs.version(" + jsString(fl.Tag) + "," + strconv.FormatBool(newerVersion(have, fl.Tag)) + ")")
	}()
}

func (a *app) openInstalled() {
	if exe := findInstalledZ(); exe != "" {
		_ = launchZ(exe, false)
	}
	a.close()
}

// cancelAndClose stops a download (its partial file is removed) and closes. An install that already started
// is left to finish: stopping it halfway would leave Z broken.
func (a *app) cancelAndClose() {
	// the screen only waits out the minimum: Z is installed, so it opens now (Audit-2 NIT on #61)
	a.mu.Lock()
	exe, on := a.padding, a.autostart
	a.padding = ""
	a.mu.Unlock()
	if exe != "" {
		if err := launchZ(exe, on); err != nil {
			a.logf("could not open Z: %v", err)
		}
		a.close()
		return
	}
	a.mu.Lock()
	cancel := a.cancel
	installing := a.running && installStarted.Load()
	a.mu.Unlock()
	if installing {
		return
	}
	if cancel != nil {
		cancel()
	}
	_ = os.RemoveAll(filepath.Join(a.workDir, "dl"))
	a.close()
}

func (a *app) close() {
	a.mu.Lock()
	if a.quitting {
		a.mu.Unlock()
		return
	}
	a.quitting = true
	a.mu.Unlock()
	a.w.Dispatch(func() { a.w.Terminate() })
}

// logf keeps a short record in %TEMP%\<ZSetup|BabiSetup>\setup.log, so a failure on someone's computer can be explained.
func (a *app) logf(format string, args ...any) {
	path := filepath.Join(a.workDir, "setup.log")
	if st, err := os.Stat(path); err == nil && st.Size() > 256<<10 {
		_ = os.Remove(path) // keep it small: only the latest runs matter
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s %s\n", time.Now().Format(time.RFC3339), fmt.Sprintf(format, args...))
}

// short keeps the window's detail line to one readable line.
func short(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > 140 {
		s = string(r[:140]) + "…"
	}
	return s
}

func jsString(s string) string { b, _ := json.Marshal(s); return string(b) }
