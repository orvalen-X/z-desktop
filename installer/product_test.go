package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Z Setup keeps every name, address and limit it had before products (Babi desktop L3b).
func TestProductZUnchanged(t *testing.T) {
	z := pickProduct("z")
	if z.Name != "Z" || z.Exe != "Z.exe" || z.WorkDir != "ZSetup" || z.Agent != "ZSetup" || !z.Updates || z.FirstMin != MinShow ||
		z.UpdateMin != MinShow || z.UpdaterDir != "z-desktop-updater" || z.Round {
		t.Fatalf("Z changed: %+v", z)
	}
	if z.Latest != "https://github.com/orvalen-X/z-desktop-releases/releases/latest" {
		t.Fatal(z.Latest)
	}
	if z.Installer.String() != `^Z-Setup-(\d+\.\d+\.\d+)\.exe$` {
		t.Fatal(z.Installer)
	}
	if productID == "z" && (releaseLatest != z.Latest || installerName != z.Installer) {
		t.Fatal("the default build is not Z")
	}
}

func TestProductBabi(t *testing.T) {
	b := pickProduct("babi")
	if b.Name != "Babi" || b.Exe != "Babi.exe" || b.WorkDir != "BabiSetup" || !b.Updates || b.FirstMin != time.Duration(0) ||
		b.UpdateMin != 0 || b.UpdaterDir != "babi-desktop-updater" || !b.Round {
		t.Fatalf("%+v", b)
	}
	if b.Latest != "https://github.com/orvalen-X/babi-desktop-releases/releases/latest" {
		t.Fatal(b.Latest)
	}
	for name, ok := range map[string]bool{"Babi-Setup-0.1.0.exe": true, "Z-Setup-0.1.0.exe": false, "Babi-Web-Setup-0.1.0.exe": false, "Babi-Setup.exe": false} {
		if b.Installer.MatchString(name) != ok {
			t.Errorf("%s: %v", name, !ok)
		}
	}
	for _, l := range []string{"he", "en", "es", "ar", "ru"} {
		if b.NoWebView[l] == "" || pickProduct("z").NoWebView[l] == "" {
			t.Errorf("no WebView2 message in %s", l)
		}
	}
}

func TestProductUnknownStops(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("an unknown product must stop the build's program")
		}
	}()
	pickProduct("x")
}

// Babi Setup's whole way, with a Babi release next to Z's names: it takes only Babi-Setup-<v>.exe.
func TestBabiFlowTakesOnlyBabisInstaller(t *testing.T) {
	old := installerName
	installerName = pickProduct("babi").Installer
	defer func() { installerName = old }()
	payload := []byte(strings.Repeat("B", 300_000))
	mux := http.NewServeMux()
	mux.HandleFunc("/SHA256SUMS.txt", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "%s  Z-Setup-0.1.0.exe\n%s  Babi-Web-Setup-0.1.0.exe\n%s  Babi-Setup-0.1.0.exe\n", sum([]byte("z")), sum([]byte("w")), sum(payload))
	})
	mux.HandleFunc("/Babi-Setup-0.1.0.exe", func(w http.ResponseWriter, r *http.Request) { w.Write(payload) })
	s := httptest.NewServer(mux)
	defer s.Close()
	sys := &fakeSys{}
	fl, got := flow(t, s.URL, sys)
	if err := fl.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	if sys.ran.Load() != 1 || (*got)[len(*got)-1].Phase != PhaseReady {
		t.Fatalf("ran %d, last %+v", sys.ran.Load(), (*got)[len(*got)-1])
	}
	if _, err := ParseSums(strings.NewReader(sum(payload) + "  Z-Setup-0.1.0.exe\n")); err == nil {
		t.Fatal("Babi Setup took Z's installer")
	}
}
