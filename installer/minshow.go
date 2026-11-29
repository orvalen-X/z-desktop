package main

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// O 29.11: Z Setup's screen stays at least MinShow, on every update and on the first install, even when the install
// is done sooner; a longer install keeps it up until the end. The time is kept for the screen's own design (a
// release's theme, an animation). The bar never runs ahead of it: 100% only when the time is up and Z is there.
// Every limit stays: the screen still closes on its own if anything goes wrong (UpdateShownWait, UpdateHardCap, back).
const MinShow = 30 * time.Second

// capByTime: the bar's value p, never past the share of the minimum that went by (from where the bar starts to 1).
func capByTime(p float64, el, min time.Duration, from float64) float64 {
	if min <= 0 {
		return p
	}
	t := from + (1-from)*float64(el)/float64(min)
	if t > 1 {
		t = 1
	}
	if p > t {
		return t
	}
	return p
}

// The update tells the new Z to wait (Z's installer opens Z long before the minimum is over):
//
//	hold         this screen is up (its content: Z Setup's process id); gone = Z may come up
//	waiting-<n>  the new Z (process n) has started and waits; Z removes it when it goes on (src/setuphold.js)
//	booted-<n>   that Z has drawn its first frame on the screen (its boot screen): this screen may go (Closure-old M1)
const holdName = "hold"

func holdPath(dir string) string { return filepath.Join(dir, holdName) }

// writeHold: the screen is up; Z waits for it from now on.
func writeHold(dir string, pid int) error {
	return os.WriteFile(holdPath(dir), []byte(strconv.Itoa(pid)), 0o600)
}

// dropHold: Z may come up. Safe to call more than once.
func dropHold(dir string) { _ = os.Remove(holdPath(dir)) }

// zWaiting: a new Z waits for this screen (a waiting-<n> file in dir).
func zWaiting(dir string) bool { return hasNumbered(dir, "waiting-") }

// zBooted: the new Z has drawn its boot screen (a booted-<n> file in dir). Z's earlier answers are removed by Z
// before every update (src/handover.js), so one here is this update's.
func zBooted(dir string) bool { return hasNumbered(dir, "booted-") }

// hasNumbered: a file named prefix<number> is in dir.
func hasNumbered(dir, prefix string) bool {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, e := range ents {
		if n, ok := strings.CutPrefix(e.Name(), prefix); ok && n != "" && strings.Trim(n, "0123456789") == "" {
			return true
		}
	}
	return false
}
