package main

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestAwayFrom(t *testing.T) {
	// two displays, one left of the primary: the window starts left of both, fully outside
	virtual := screenRect{-1920, -200, 1920 + 2560, 1640}
	x, y := awayFrom(virtual, 2560)
	if x+2560 > virtual.X || y != virtual.Y {
		t.Fatalf("got %d,%d", x, y)
	}
}

func TestIsEngineWindow(t *testing.T) {
	if !isEngineWindow(0, wsOverlappedWindow) || !isEngineWindow(0, wsOverlappedWindow|0x10000000) {
		t.Fatal("the engine's window")
	}
	if isEngineWindow(1234, wsOverlappedWindow) || isEngineWindow(0, 0x80000000) || isEngineWindow(0, 0x00C00000) {
		t.Fatal("a child, a popup or a window without the full frame is not it")
	}
}

func TestColors(t *testing.T) {
	if webviewBackground(true) != "FF0A0A0C" || webviewBackground(false) != "FFE7E7EA" {
		t.Fatal("engine colors")
	}
	if a := webviewArgs(); !strings.Contains(a, "--disable-features=CalculateNativeWinOcclusion") || !strings.Contains(a, "--disable-backgrounding-occluded-windows") {
		t.Fatal("the page keeps drawing while covered")
	}
	if screenColor(true) != 0x0C0A0A || screenColor(false) != 0xEAE7E7 {
		t.Fatal("colors")
	}
}

func TestBackPath(t *testing.T) {
	dir := filepath.Join("T", "ZSetup")
	if got := backPath(filepath.Join(dir, "ready-42")); got != filepath.Join(dir, "back-42") {
		t.Fatalf("got %q", got)
	}
}
