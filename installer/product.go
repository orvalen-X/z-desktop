package main

import (
	"fmt"
	"regexp"
	"time"
)

// Babi desktop L3b (O 23.12): the same small Setup installs Babi too, built once per product. The build picks the
// product with -ldflags "-X main.productID=babi" (scripts/build-setup.mjs); without it the program is Z Setup,
// with every name, address and limit exactly as before. Only the first install differs per product: the update
// screen (--update, update.go) is Z's only, because Babi updates with its plain installer.
var productID = "z"

type product struct {
	ID   string
	Name string // the program's name: the window title, the Uninstall entry's DisplayName, <Name>.exe
	// The newest release's page in the product's files-only repo; both files are read from the one tag it points to.
	Latest string
	// The full installer inside the release, e.g. "Z-Setup-0.3.0.exe" (electron-builder's nsis artifactName).
	Installer *regexp.Regexp
	Exe       string // the installed program, in its install folder
	WorkDir   string // the folder under %TEMP% for the download and setup.log
	Agent     string // the User-Agent of every request
	// FirstMin: the install screen stays at least this long on the first install (Z: MinShow, O 29.11; Babi: none,
	// O 22.12).
	FirstMin time.Duration
	// Updates: this program also shows the product's updates (--update). Only Z hands its updates over.
	Updates bool
	// NoWebView is the message shown when Windows lacks WebView2, in the five languages.
	NoWebView map[string]string
}

var products = map[string]product{
	"z": {
		ID:        "z",
		Name:      "Z",
		Latest:    "https://github.com/orvalen-X/z-desktop-releases/releases/latest",
		Installer: regexp.MustCompile(`^Z-Setup-(\d+\.\d+\.\d+)\.exe$`),
		Exe:       "Z.exe",
		WorkDir:   "ZSetup",
		Agent:     "ZSetup",
		FirstMin:  MinShow,
		Updates:   true,
		NoWebView: map[string]string{
			"he": "חסר רכיב של Windows שהתקנת Z צריכה (WebView2). אפשר להוריד את ההתקנה המלאה של Z מ-orvalen-official.com.",
			"ar": "ينقص مكوّن من Windows يحتاجه مثبّت Z ‏(WebView2). يمكنك تنزيل مثبّت Z الكامل من orvalen-official.com.",
			"es": "Falta un componente de Windows que necesita el instalador de Z (WebView2). Descarga el instalador completo de Z en orvalen-official.com.",
			"ru": "Не хватает компонента Windows, нужного установщику Z (WebView2). Скачайте полный установщик Z на orvalen-official.com.",
			"en": "A Windows component Z Setup needs (WebView2) is missing. Download the full Z installer from orvalen-official.com.",
		},
	},
	"babi": {
		ID:        "babi",
		Name:      "Babi",
		Latest:    "https://github.com/orvalen-X/babi-desktop-releases/releases/latest",
		Installer: regexp.MustCompile(`^Babi-Setup-(\d+\.\d+\.\d+)\.exe$`),
		Exe:       "Babi.exe",
		WorkDir:   "BabiSetup",
		Agent:     "BabiSetup",
		FirstMin:  0,
		Updates:   false,
		NoWebView: map[string]string{
			"he": "חסר רכיב של Windows שהתקנת Babi צריכה (WebView2). אפשר להוריד את ההתקנה המלאה של Babi מ-babi.chat.",
			"ar": "ينقص مكوّن من Windows يحتاجه مثبّت Babi ‏(WebView2). يمكنك تنزيل مثبّت Babi الكامل من babi.chat.",
			"es": "Falta un componente de Windows que necesita el instalador de Babi (WebView2). Descarga el instalador completo de Babi en babi.chat.",
			"ru": "Не хватает компонента Windows, нужного установщику Babi (WebView2). Скачайте полный установщик Babi на babi.chat.",
			"en": "A Windows component Babi Setup needs (WebView2) is missing. Download the full Babi installer from babi.chat.",
		},
	},
}

// pickProduct returns the named product; an unknown name is a build mistake, so the program stops at once.
func pickProduct(id string) product {
	p, ok := products[id]
	if !ok {
		panic(fmt.Sprintf("unknown product %q", id))
	}
	return p
}

var prod = pickProduct(productID)
