package main

import (
	"path/filepath"
	"testing"
)

func TestOthersToCover(t *testing.T) {
	main := screenRect{0, 0, 2560, 1440}
	left := screenRect{-1920, 200, 1920, 1080}
	above := screenRect{0, -1080, 1920, 1080}
	got := othersToCover([]screenRect{main, left, above}, main)
	if len(got) != 2 || got[0] != left || got[1] != above {
		t.Fatalf("got %v", got)
	}
	if got := othersToCover([]screenRect{main}, main); len(got) != 0 {
		t.Fatalf("one display: %v", got)
	}
	// a display mostly under the update window is not covered again; a bad rectangle is skipped
	near := screenRect{100, 0, 2560, 1440}
	if got := othersToCover([]screenRect{near, {0, 0, 0, 100}, {0, 0, 30000, 10}}, main); len(got) != 0 {
		t.Fatalf("got %v", got)
	}
	if coverColor(true) != 0x0C0A0A || coverColor(false) != 0xEAE7E7 {
		t.Fatal("colors")
	}
}

func TestBackPath(t *testing.T) {
	dir := filepath.Join("T", "ZSetup")
	if got := backPath(filepath.Join(dir, "ready-42")); got != filepath.Join(dir, "back-42") {
		t.Fatalf("got %q", got)
	}
}
