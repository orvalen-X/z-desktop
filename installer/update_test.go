package main

import (
	"errors"
	"os"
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
	waitAt    time.Duration // after install, the new Z starts and waits for the screen (0 = never waits)
	held      bool          // the screen still holds Z back
	bootAt    time.Duration // after its window is first seen, Z says its boot screen is drawn (0 = never says)
	seenAt    time.Time     // when the watch first saw Z's window
}

func (f *fakeUpd) ZBooted() bool {
	return f.bootAt > 0 && !f.seenAt.IsZero() && f.now.Sub(f.seenAt) >= f.bootAt
}

// ZWaiting: Z started and waits while held; once let go its window comes up a moment later.
func (f *fakeUpd) ZWaiting() bool {
	return f.waitAt > 0 && f.held && !f.installed.IsZero() && f.now.Sub(f.installed) >= f.waitAt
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
	up := f.windowShown(exe)
	if up && f.seenAt.IsZero() {
		f.seenAt = f.now
	}
	return up
}
func (f *fakeUpd) windowShown(exe string) bool {
	if len(f.launched) > 0 {
		return true
	}
	if f.waitAt > 0 {
		return !f.held && !f.installed.IsZero() && f.now.Sub(f.installed) >= f.waitAt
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
	// opened about 45 s after the install; this Z never says its boot screen is drawn, so the screen goes PaintCap later
	if d := f.seenAt.Sub(f.installed); d < 45*time.Second || d > 47*time.Second || f.now.Sub(f.seenAt) < PaintCap {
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

func runWatchMin(f *fakeUpd) (string, []UpdateState, time.Duration) {
	return runWatchWithMin(f, MinShow)
}

func runWatchWithMin(f *fakeUpd, min time.Duration) (string, []UpdateState, time.Duration) {
	f.start = time.Date(2026, 11, 29, 15, 0, 0, 0, time.UTC)
	f.now = f.start
	f.held = true
	var states []UpdateState
	var releasedAt time.Duration
	w := &UpdateWatch{
		Version: "0.4.11", Sys: f, Min: min,
		Now:    func() time.Time { return f.now },
		Sleep:  func(d time.Duration) { f.now = f.now.Add(d) },
		Report: func(s UpdateState) { states = append(states, s) },
		Release: func() {
			if f.held {
				f.held = false
				releasedAt = f.now.Sub(f.start)
			}
		},
	}
	return w.Run(), states, releasedAt
}

func TestUpdateWatchMinimum(t *testing.T) {
	// a fast install (5 s), Z starts and waits at 7 s: let go only at 30 s, then the screen ends when Z shows
	f := &fakeUpd{installAt: 5 * time.Second, waitAt: 2 * time.Second}
	got, states, rel := runWatchMin(f)
	if got != "ok" || len(f.launched) != 0 {
		t.Fatalf("got %s, launched %v", got, f.launched)
	}
	if rel < MinShow || rel > MinShow+time.Second {
		t.Fatalf("Z let go at %v, want the minimum", rel)
	}
	last := 0.0
	for _, s := range states[:len(states)-1] {
		if s.P < last {
			t.Fatalf("the bar went back: %v after %v", s.P, last)
		}
		last = s.P
	}
	if p := states[len(states)/4].P; p >= 0.5 {
		t.Fatalf("the bar ran ahead of the time: %v at a quarter", p)
	}
	if end := states[len(states)-1]; end.Phase != "ok" || end.P != 1 {
		t.Fatalf("ends at 100%%: %+v", end)
	}
	gos := 0
	for i, s := range states {
		if s.Phase == "go" {
			gos++
			for _, after := range states[i+1 : len(states)-1] {
				if after.Phase != "go" && after.Phase != "ok" {
					t.Fatalf("after go only ok: %+v", after)
				}
			}
		}
	}
	if gos != 1 {
		t.Fatalf("go told %d times", gos)
	}
	// Z never said its boot screen was drawn: the screen goes PaintCap after Z's window came up, not sooner
	if d := f.now.Sub(f.seenAt); d < PaintCap || d > PaintCap+bootTick {
		t.Fatalf("closed %v after Z's window came up, want %v", d, PaintCap)
	}
	// a slow install (50 s): no extra wait, Z is let go as soon as it waits
	f = &fakeUpd{installAt: 50 * time.Second, waitAt: 2 * time.Second}
	got, _, rel = runWatchMin(f)
	if got != "ok" || rel < 52*time.Second || rel > 53*time.Second {
		t.Fatalf("slow install: got %s, let go at %v", got, rel)
	}
	// a Z that never waits (it shows at once): the screen still stays the minimum, then ends
	f = &fakeUpd{installAt: 5 * time.Second, showAt: time.Second}
	got, _, _ = runWatchMin(f)
	if got != "ok" || f.now.Sub(f.start) < MinShow {
		t.Fatalf("Z that did not wait: got %s after %v", got, f.now.Sub(f.start))
	}
	// late: Z is let go before the Z that is there is opened
	f = &fakeUpd{anyZ: `C:\Z\Z.exe`}
	got, _, rel = runWatchMin(f)
	if got != "late" || rel == 0 || len(f.launched) != 1 {
		t.Fatalf("late: got %s, let go at %v, launched %v", got, rel, f.launched)
	}
}

func TestUpdateWatchWaitsForZsBootScreen(t *testing.T) {
	// Z draws its boot screen 2 s after its window came up (a slow disk): the screen goes only then, never before
	f := &fakeUpd{installAt: 5 * time.Second, waitAt: 2 * time.Second, bootAt: 2 * time.Second}
	got, _, rel := runWatchMin(f)
	d := f.now.Sub(f.seenAt)
	if got != "ok" || d < 2*time.Second || d > 2*time.Second+bootTick {
		t.Fatalf("got %s, closed %v after Z's window came up, want when Z said so (2s)", got, d)
	}
	// Z says so at once: the screen still lets the Z grow (MorphTime) first
	f = &fakeUpd{installAt: 5 * time.Second, waitAt: 2 * time.Second, bootAt: time.Millisecond}
	got, _, rel = runWatchMin(f)
	if d := f.now.Sub(f.start) - rel; got != "ok" || d < MorphTime || d > MorphTime+updateTick+bootTick {
		t.Fatalf("got %s, closed %v after go, want the morph (%v)", got, d, MorphTime)
	}
}

func TestCapByTime(t *testing.T) {
	if capByTime(0.9, 0, MinShow, 0.1) != 0.1 || capByTime(0.9, MinShow/2, MinShow, 0.1) != 0.55 || capByTime(1, time.Hour, MinShow, 0.1) != 1 {
		t.Fatal("cap")
	}
	if capByTime(0.3, time.Hour, MinShow, 0.1) != 0.3 || capByTime(0.7, 0, 0, 0.1) != 0.7 {
		t.Fatal("never above the real value; no minimum leaves it")
	}
}

func TestHoldFiles(t *testing.T) {
	dir := t.TempDir()
	if zWaiting(dir) {
		t.Fatal("empty")
	}
	if err := writeHold(dir, 4242); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(holdPath(dir)); string(b) != "4242" {
		t.Fatalf("hold %q", b)
	}
	_ = os.WriteFile(filepath.Join(dir, "waiting-x"), nil, 0o600)
	_ = os.WriteFile(filepath.Join(dir, "waiting-"), nil, 0o600)
	if zWaiting(dir) {
		t.Fatal("only waiting-<number>")
	}
	_ = os.WriteFile(filepath.Join(dir, "waiting-77"), nil, 0o600)
	if !zWaiting(dir) || zBooted(dir) {
		t.Fatal("waiting")
	}
	_ = os.WriteFile(filepath.Join(dir, "booted-x"), nil, 0o600)
	if zBooted(dir) {
		t.Fatal("only booted-<number>")
	}
	_ = os.WriteFile(filepath.Join(dir, "booted-77"), nil, 0o600)
	if !zBooted(dir) {
		t.Fatal("booted")
	}
	dropHold(dir)
	dropHold(dir)
	if _, err := os.Stat(holdPath(dir)); !os.IsNotExist(err) {
		t.Fatal("dropped")
	}
}

// Babi (O 28.12): no minimum. The new app that waits is let go at once, and the screen ends when it is up.
func TestUpdateWatchNoMinimumBabi(t *testing.T) {
	if pickProduct("babi").UpdateMin != 0 || pickProduct("z").UpdateMin != MinShow {
		t.Fatal("Babi has no minimum, Z keeps MinShow")
	}
	f := &fakeUpd{installAt: 5 * time.Second, waitAt: 2 * time.Second}
	got, states, rel := runWatchWithMin(f, 0)
	if got != "ok" || len(f.launched) != 0 {
		t.Fatalf("got %s, launched %v", got, f.launched)
	}
	if rel > 8*time.Second {
		t.Fatalf("the app was held until %v with no minimum", rel)
	}
	if end := states[len(states)-1]; end.Phase != "ok" || end.P != 1 {
		t.Fatalf("ends at 100%%: %+v", end)
	}
	if d := f.now.Sub(f.start); d >= MinShow {
		t.Fatalf("the screen stayed %v, as long as Z's minimum", d)
	}
}
