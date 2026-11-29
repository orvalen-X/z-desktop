package main

import (
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func goodArgs(tmp string) []string {
	return []string{"--update", "--version", "0.4.11", "--lang", "he", "--dark", "1", "--name", "Z - DNA · 0.4.11",
		"--rect", "-1920,0,1920,1080", "--ready", filepath.Join(tmp, "ready-4242")}
}

func TestParseUpdateArgs(t *testing.T) {
	tmp := t.TempDir()
	u, err := ParseUpdateArgs(goodArgs(tmp), tmp)
	if err != nil || u == nil {
		t.Fatalf("good args: %v", err)
	}
	if u.Version != "0.4.11" || u.Lang != "he" || !u.Dark || u.Name != "Z - DNA · 0.4.11" || u.X != -1920 || u.W != 1920 || u.H != 1080 {
		t.Fatalf("parsed %+v", u)
	}
	if u, err := ParseUpdateArgs(nil, tmp); u != nil || err != nil {
		t.Fatal("no arguments is the normal Z Setup")
	}
	if u, err := ParseUpdateArgs([]string{"--other"}, tmp); u != nil || err != nil {
		t.Fatal("not --update first is the normal Z Setup")
	}
	bad := map[string]func([]string) []string{
		"bad version":  func(a []string) []string { a[2] = "0.4.11-beta"; return a },
		"bad language": func(a []string) []string { a[4] = "fr"; return a },
		"bad dark":     func(a []string) []string { a[6] = "yes"; return a },
		"bad name":     func(a []string) []string { a[8] = "Z <b>"; return a },
		"long name": func(a []string) []string {
			a[8] = "Zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"
			return a
		},
		"bad rect":      func(a []string) []string { a[10] = "0,0,10,10"; return a },
		"rect parts":    func(a []string) []string { a[10] = "0,0,1920"; return a },
		"ready outside": func(a []string) []string { a[12] = filepath.Join(tmp, "other", "ready-1"); return a },
		"ready name":    func(a []string) []string { a[12] = filepath.Join(tmp, "Z.exe"); return a },
		"ready relative": func(a []string) []string {
			a[12] = filepath.Join("ZSetup", "ready-1")
			return a
		},
		"unknown": func(a []string) []string { return append(a, "--exec", "x") },
		"odd":     func(a []string) []string { return append(a, "--exec") },
		"missing": func(a []string) []string { return a[:11] },
		"twice":   func(a []string) []string { return append(a, "--lang", "en") },
	}
	for name, f := range bad {
		if u, err := ParseUpdateArgs(f(goodArgs(tmp)), tmp); err == nil || u != nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

type fakeUpd struct {
	now       time.Time
	installAt time.Duration // 0 = never
	showAt    time.Duration // after install (0 = never shows by itself)
	start     time.Time
	installed time.Time
	launched  []string
	launchErr error
	shownOld  bool
	anyZ      string
	instUntil time.Duration // the installer runs until then (0 = not running)
}

func (f *fakeUpd) InstallerRunning() bool { return f.instUntil > 0 && f.now.Sub(f.start) < f.instUntil }

func (f *fakeUpd) InstalledExe(v string) string {
	if f.installAt > 0 && f.now.Sub(f.start) >= f.installAt {
		if f.installed.IsZero() {
			f.installed = f.now
		}
		return `C:\Z\Z.exe`
	}
	return ""
}
func (f *fakeUpd) AnyZ() string { return f.anyZ }
func (f *fakeUpd) WindowShown(exe string) bool {
	if len(f.launched) > 0 {
		return true
	}
	if exe == f.anyZ && f.installAt == 0 {
		return f.shownOld
	}
	return f.showAt > 0 && !f.installed.IsZero() && f.now.Sub(f.installed) >= f.showAt
}
func (f *fakeUpd) Launch(exe string) error { f.launched = append(f.launched, exe); return f.launchErr }

func runWatch(f *fakeUpd) (string, []UpdateState) {
	f.start = time.Date(2026, 11, 29, 15, 0, 0, 0, time.UTC)
	f.now = f.start
	var states []UpdateState
	w := &UpdateWatch{
		Version: "0.4.11", Sys: f,
		Now:    func() time.Time { return f.now },
		Sleep:  func(d time.Duration) { f.now = f.now.Add(d) },
		Report: func(s UpdateState) { states = append(states, s) },
	}
	return w.Run(), states
}

func TestUpdateWatchNormal(t *testing.T) {
	f := &fakeUpd{installAt: 30 * time.Second, showAt: 4 * time.Second}
	got, states := runWatch(f)
	if got != "ok" || len(f.launched) != 0 {
		t.Fatalf("got %s, launched %v", got, f.launched)
	}
	last := 0.0
	for _, s := range states {
		if s.P < last {
			t.Fatalf("the bar went back: %v after %v", s.P, last)
		}
		if s.Phase == "in" && (s.P < updateStart || s.P >= 0.90) {
			t.Fatalf("installing outside 10%%..90%%: %v", s.P)
		}
		last = s.P
	}
	if states[0].Phase != "in" || states[0].P != updateStart {
		t.Fatalf("starts where Z handed over: %+v", states[0])
	}
	if end := states[len(states)-1]; end.Phase != "ok" || end.P != 1 {
		t.Fatalf("ends at 100%%: %+v", end)
	}
}

func TestUpdateWatchOpensZWhenTheInstallerDidNot(t *testing.T) {
	f := &fakeUpd{installAt: 20 * time.Second}
	got, _ := runWatch(f)
	if got != "ok" || len(f.launched) != 1 || f.launched[0] != `C:\Z\Z.exe` {
		t.Fatalf("got %s, launched %v", got, f.launched)
	}
	if d := f.now.Sub(f.installed); d < 45*time.Second || d > 47*time.Second {
		t.Fatalf("opened after %v, want about 45s after the install (no installer running)", d)
	}
}

func TestUpdateWatchLateOpensTheZThatIsThere(t *testing.T) {
	f := &fakeUpd{anyZ: `C:\Z\Z.exe`}
	got, states := runWatch(f)
	if got != "late" || len(f.launched) != 1 {
		t.Fatalf("got %s, launched %v", got, f.launched)
	}
	if d := f.now.Sub(f.start); d < 3*time.Minute || d > 3*time.Minute+10*time.Second {
		t.Fatalf("gave up after %v, want 3 minutes and the few seconds the message shows", d)
	}
	seen := false
	for _, s := range states {
		if s.Phase == "late" {
			seen = true
		}
	}
	if !seen {
		t.Fatal("the page was told it did not finish")
	}
}

func TestUpdateWatchLateWithZAlreadyOpenOrMissing(t *testing.T) {
	f := &fakeUpd{anyZ: `C:\Z\Z.exe`, shownOld: true}
	if got, _ := runWatch(f); got != "late" || len(f.launched) != 0 {
		t.Fatalf("Z already on the screen is not opened twice: %v", f.launched)
	}
	f = &fakeUpd{}
	if got, _ := runWatch(f); got != "late" || len(f.launched) != 0 {
		t.Fatal("no Z installed: nothing to open")
	}
	f = &fakeUpd{installAt: time.Second, launchErr: errors.New("denied")}
	if got, _ := runWatch(f); got != "ok" {
		t.Fatal("a failed open still ends")
	}
}

func TestGuardWindowAlwaysCloses(t *testing.T) {
	type timer struct {
		d time.Duration
		f func()
	}
	run := func(shown bool) (closes int, timers []timer) {
		guardWindow(func(d time.Duration, f func()) { timers = append(timers, timer{d, f}) }, func() bool { return shown }, func() { closes++ })
		for _, tm := range timers {
			tm.f()
		}
		return
	}
	closes, timers := run(false)
	if len(timers) != 2 || timers[0].d != UpdateShownWait || timers[1].d != UpdateHardCap || closes != 2 {
		t.Fatalf("a page that never says it is up: closed %d times, timers %v", closes, timers)
	}
	if closes, _ := run(true); closes != 1 {
		t.Fatalf("a page that is up still closes at the cap: %d", closes)
	}
	if UpdateHardCap <= 5*time.Minute+45*time.Second+20*time.Second+30*time.Second+time.Second {
		t.Fatal("the cap must be longer than the longest watch")
	}
}

func TestUpdateWatchNeverOpensZWhileTheInstallerRuns(t *testing.T) {
	// slow install: still running at 3 minutes, done at 4; the watch keeps going and Z opens normally
	f := &fakeUpd{instUntil: 4*time.Minute + 10*time.Second, installAt: 4 * time.Minute, showAt: 15 * time.Second, anyZ: `C:\Z\Z.exe`}
	if got, _ := runWatch(f); got != "ok" || len(f.launched) != 0 {
		t.Fatalf("slow install: got %s, launched %v", got, f.launched)
	}
	// stuck installer: past 5 minutes it is still running: says so, and does not open Z
	f = &fakeUpd{instUntil: time.Hour, anyZ: `C:\Z\Z.exe`}
	got, states := runWatch(f)
	if got != "late" || len(f.launched) != 0 {
		t.Fatalf("stuck installer: got %s, launched %v", got, f.launched)
	}
	if d := f.now.Sub(f.start); d < 5*time.Minute || d > 5*time.Minute+10*time.Second {
		t.Fatalf("gave up after %v, want 5 minutes", d)
	}
	if states[len(states)-1].Phase != "late" {
		t.Fatal("the page was told")
	}
	// installed, the installer still finishing past the open wait: it opens Z itself, so we do not
	f = &fakeUpd{installAt: 10 * time.Second, instUntil: 70 * time.Second, showAt: 66 * time.Second}
	if got, _ := runWatch(f); got != "ok" || len(f.launched) != 0 {
		t.Fatalf("installer finishing: got %s, launched %v", got, f.launched)
	}
}
