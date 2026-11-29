// Update mode (layer 3, O 29.11): the screen of an update after "Update and open", from 10% to Z opening again.
//
// Z cannot draw anything while its own files are being replaced, so it hands the screen over: it starts a copy of
// this program (bundled with Z, copied to %TEMP% so the installer can replace Z's folder) with --update, waits until
// this window is up, and then lets its updater install the new version as before (the updater still checks the
// download and runs the installer, and the installer opens Z again). This window covers the same display, in the
// same design as Z's update screen, continues from 10%, and closes the moment the new Z is on the screen. If the new
// version is not installed within 3 minutes, it says so briefly and opens the Z that is there. Nothing gets stuck.
// This file has no Windows code, so the whole watch is tested on any system; the window lives in main_windows.go.
package main

import (
	"errors"
	"math"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// UpdateArgs is what Z passes: --update --version 0.4.11 --lang he --dark 1 --name "Z - DNA · 0.4.11"
// --rect x,y,w,h (the display, in screen pixels) --ready <the folder of this copy>\ready-<Z's pid>.
type UpdateArgs struct {
	Version    string
	Lang       string
	Dark       bool
	Name       string
	X, Y, W, H int
	Ready      string
}

var (
	plainVersion = regexp.MustCompile(`^\d{1,5}\.\d{1,5}\.\d{1,5}$`)
	readyName    = regexp.MustCompile(`^ready-\d{1,10}$`)
)

// ParseUpdateArgs reads Z's arguments. No --update first: nil, nil (the normal Z Setup). Anything unexpected is an
// error, and the program then does nothing (Z installs as before when this window does not say it is up).
// exeDir is the folder of this copy (Z copies it to %TEMP%\ZSetup): the "ready" file may only be an empty file
// next to it, named ready-<number>.
func ParseUpdateArgs(args []string, exeDir string) (*UpdateArgs, error) {
	if len(args) == 0 || args[0] != "--update" {
		return nil, nil
	}
	if len(args)%2 != 1 {
		return nil, errors.New("arguments come in pairs")
	}
	u := &UpdateArgs{}
	seen := map[string]bool{}
	for i := 1; i < len(args); i += 2 {
		k, v := args[i], args[i+1]
		if seen[k] {
			return nil, errors.New("twice: " + k)
		}
		seen[k] = true
		switch k {
		case "--version":
			if !plainVersion.MatchString(v) {
				return nil, errors.New("bad version")
			}
			u.Version = v
		case "--lang":
			if pickLang([]string{v}) != v {
				return nil, errors.New("bad language")
			}
			u.Lang = v
		case "--dark":
			if v != "0" && v != "1" {
				return nil, errors.New("bad dark")
			}
			u.Dark = v == "1"
		case "--name":
			if !cleanName(v) {
				return nil, errors.New("bad name")
			}
			u.Name = v
		case "--rect":
			p := strings.Split(v, ",")
			if len(p) != 4 {
				return nil, errors.New("bad rect")
			}
			n := make([]int, 4)
			for j, s := range p {
				x, err := strconv.Atoi(s)
				if err != nil {
					return nil, errors.New("bad rect")
				}
				n[j] = x
			}
			if n[0] < -40000 || n[0] > 40000 || n[1] < -40000 || n[1] > 40000 || n[2] < 320 || n[2] > 20000 || n[3] < 240 || n[3] > 20000 {
				return nil, errors.New("bad rect")
			}
			u.X, u.Y, u.W, u.H = n[0], n[1], n[2], n[3]
		case "--ready":
			if !filepath.IsAbs(v) || !readyName.MatchString(filepath.Base(v)) || exeDir == "" ||
				!strings.EqualFold(filepath.Clean(filepath.Dir(v)), filepath.Clean(exeDir)) {
				return nil, errors.New("bad ready file")
			}
			u.Ready = v
		default:
			return nil, errors.New("unknown argument " + k)
		}
	}
	for _, k := range []string{"--version", "--lang", "--dark", "--name", "--rect", "--ready"} {
		if !seen[k] {
			return nil, errors.New("missing " + k)
		}
	}
	return u, nil
}

// cleanName: the release name and number as Z shows them ("Z - DNA · 0.4.11"): short, one line, letters,
// digits and a few marks.
func cleanName(s string) bool {
	if s == "" || len([]rune(s)) > 60 {
		return false
	}
	for _, r := range s {
		if !(unicode.IsLetter(r) || unicode.IsDigit(r) || strings.ContainsRune(" -.·()", r)) {
			return false
		}
	}
	return true
}

// UpdateSys is what the watch needs from the computer, so tests can replace it.
type UpdateSys interface {
	InstalledExe(version string) string // Z.exe of this version once the installer has registered it, or ""
	AnyZ() string                       // Z.exe of whatever version is installed, or ""
	WindowShown(exe string) bool        // a window of this Z.exe is on the screen
	Launch(exe string) error            // opens Z, with no arguments
	InstallerRunning() bool             // the update's installer (run by Z's updater from its pending folder) still runs
	ZWaiting() bool                     // the new Z has started and waits for this screen to end (minshow.go)
	ZBooted() bool                      // the new Z has drawn its boot screen (minshow.go)
}

// UpdateState is what the page draws: the phase and 0..1.
//
//	in: installing · op: installed, Z is opening · go: Z comes up now, the Z grows into Z's own boot screen
//	(O 29.11, sketch https://claude.ai/artifact/2SuyM8DHX2MpmizELPZrsj) · ok: Z is on the screen · late: it did not finish
type UpdateState struct {
	Phase string  `json:"phase"`
	P     float64 `json:"p"`
}

// UpdateWatch follows one update from the moment this window is up.
type UpdateWatch struct {
	Version  string
	Sys      UpdateSys
	Now      func() time.Time
	Sleep    func(time.Duration)
	Report   func(UpdateState)
	Limit    time.Duration // the new version should be installed by then (0 = 3 minutes)
	Extra    time.Duration // ...or, while the installer still runs (a slow disk, a virus scan), by Limit+Extra (0 = 2 minutes)
	OpenWait time.Duration // installed, but the installer did not open Z by then: open it ourselves (0 = 45s)
	Min      time.Duration // the screen stays at least this long (O 29.11: MinShow); 0 = no minimum
	Release  func()        // lets the waiting Z come up (minshow.go); called once the minimum is over, and before late
	Log      func(string)
}

// The hand-over to Z's boot screen (O 29.11): the page's Z grows into the boot screen's Z (MorphTime), and the screen
// stays over the new Z until that is done and Z says it has drawn its boot screen (booted-<pid>, src/setuphold.js;
// before that its window shows its plain base color), so the two Z sit on each other and nothing in between shows.
// A Z that never says so (an older one, or one that did not wait) still ends this screen PaintCap after its window
// came up (Closure-old M1).
const (
	MorphTime = 900 * time.Millisecond
	PaintCap  = 5 * time.Second
)

const (
	updateStart = 0.10 // where Z's update screen handed over
	updateTau   = 14 * time.Second
	updateTick  = 250 * time.Millisecond
	bootTick    = 50 * time.Millisecond // while the Z grows: this screen goes within a frame or three of Z's boot screen
)

// installShare: the bar while the installer runs, slow and natural, from 10% towards 90% (about 30 seconds in
// practice), never past it until the new version is really installed.
func installShare(el time.Duration) float64 {
	return updateStart + 0.80*(1-math.Exp(-float64(el)/float64(updateTau)))
}

// Run returns "ok" when the new Z is on the screen (or was opened and given time to appear), "late" otherwise.
func (u *UpdateWatch) Run() string {
	limit, extra, openWait := u.Limit, u.Extra, u.OpenWait
	if limit == 0 {
		limit = 3 * time.Minute
	}
	if extra == 0 {
		extra = 2 * time.Minute
	}
	if openWait == 0 {
		openWait = 45 * time.Second
	}
	log := func(s string) {
		if u.Log != nil {
			u.Log(s)
		}
	}
	start := u.Now()
	exe := ""
	var installedAt, launchedAt, runningAt time.Time
	// the bar never runs ahead of the minimum: 100% only when the time is up and Z is there (O 29.11)
	report := func(s UpdateState, now time.Time) {
		if u.Min > 0 {
			s.P = capByTime(s.P, now.Sub(start), u.Min, updateStart)
		}
		u.Report(s)
	}
	minOver := func(now time.Time) bool { return now.Sub(start) >= u.Min }
	released := false
	release := func() {
		if !released && u.Release != nil {
			released = true
			u.Release()
		}
	}
	var goAt, zShownAt time.Time
	goNow := func(now time.Time) {
		if goAt.IsZero() {
			goAt = now
			u.Report(UpdateState{Phase: "go", P: 1})
		}
	}
	for {
		now := u.Now()
		if exe == "" {
			if exe = u.Sys.InstalledExe(u.Version); exe != "" {
				installedAt = now
				log("installed " + u.Version)
			}
		}
		if exe == "" {
			if el := now.Sub(start); el > limit+extra || (el > limit && !u.Sys.InstallerRunning()) {
				release()
				return u.late()
			}
			report(UpdateState{Phase: "in", P: installShare(now.Sub(start))}, now)
			u.Sleep(updateTick)
			continue
		}
		if u.Sys.WindowShown(exe) {
			if !minOver(now) {
				// a Z that did not wait (it came up anyway): this screen stays above it until the minimum is over
				report(UpdateState{Phase: "op", P: 1}, now)
				u.Sleep(updateTick)
				continue
			}
			release()
			goNow(now)
			if zShownAt.IsZero() {
				zShownAt = now
			}
			booted := u.Sys.ZBooted()
			if now.Sub(goAt) < MorphTime || (!booted && now.Sub(zShownAt) < PaintCap) {
				// the Z grows into Z's boot screen, and Z paints it under this screen
				u.Sleep(bootTick)
				continue
			}
			u.Report(UpdateState{Phase: "ok", P: 1})
			if booted {
				log("Z is open")
			} else {
				log("Z is open (it did not say its boot screen was drawn)")
			}
			return "ok"
		}
		// While the installer still runs, this phase has no limit of its own: the window's UpdateHardCap closes it
		// (guardWindow), so a stuck installer never keeps it on the screen (Audit-2 r3 NIT on #49).
		waiting := u.Sys.ZWaiting()
		p := 0.95
		if waiting {
			p = 1 // Z is there; the bar fills with the time left
			if minOver(now) && !released {
				log("the minimum is over: Z comes up")
				release()
				goNow(now) // Z starts now (a second or two): the Z grows meanwhile
			}
		}
		if goAt.IsZero() {
			report(UpdateState{Phase: "op", P: p}, now)
		}
		if u.Sys.InstallerRunning() || waiting {
			runningAt = now // Z is starting (or the installer opens it): never opened twice
		}
		switch {
		case launchedAt.IsZero() && now.Sub(installedAt) > openWait && now.Sub(runningAt) > 20*time.Second:
			// the installer opens Z itself when it ends; it ended a while ago and did not, so open it
			log("Z did not open by itself: opening it")
			if err := u.Sys.Launch(exe); err != nil {
				log("could not open Z: " + err.Error())
			}
			launchedAt = now
		case !launchedAt.IsZero() && now.Sub(launchedAt) > 30*time.Second:
			log("Z was opened, but its window did not show in time")
			return "ok"
		}
		u.Sleep(updateTick)
	}
}

// late: says so (the page shows it for a few seconds), opens the Z that is installed, and waits for its window.
// Never while the installer still runs: Z would start from a half-replaced folder, or the installer would close it
// (Closure-old M1 on #49). Then the installer opens Z itself when it ends.
func (u *UpdateWatch) late() string {
	if u.Release != nil {
		u.Release() // a Z opened from here must not wait for this screen
	}
	if u.Log != nil {
		u.Log("the new version was not installed in time")
	}
	u.Report(UpdateState{Phase: "late", P: 1})
	u.Sleep(5 * time.Second)
	if u.Sys.InstallerRunning() {
		if u.Log != nil {
			u.Log("the installer still runs: it opens Z when it ends")
		}
		return "late"
	}
	z := u.Sys.AnyZ()
	if z == "" {
		return "late"
	}
	if !u.Sys.WindowShown(z) {
		if err := u.Sys.Launch(z); err != nil && u.Log != nil {
			u.Log("could not open Z: " + err.Error())
		}
	}
	deadline := u.Now().Add(30 * time.Second)
	for !u.Sys.WindowShown(z) && u.Now().Before(deadline) {
		u.Sleep(updateTick)
	}
	return "late"
}

// The window has no frame, no buttons and is above everything, so it must close by itself whatever happens:
// within UpdateShownWait if its page never says it is up (Z installs anyway after 5 seconds), and after
// UpdateHardCap in any case (longer than the longest watch: 5 minutes to install, then up to 45 + 20 + 30 seconds
// for Z to open). Audit-2 F1 on #49.
const (
	UpdateShownWait = 15 * time.Second
	UpdateHardCap   = 8 * time.Minute
)

// guardWindow arranges both limits. after is time.AfterFunc in the program; shown tells whether the page said it
// is up; close closes the window (safe to call more than once).
func guardWindow(after func(time.Duration, func()), shown func() bool, close func()) {
	after(UpdateShownWait, func() {
		if !shown() {
			close()
		}
	})
	after(UpdateHardCap, close)
}
