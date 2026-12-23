<p align="center"><img src="docs/banner.png" alt="Z by Orvalen for desktop: the whole screen is Z." width="100%"></p>

# Z for desktop

Z is an operating system that runs on the web. This app opens Z on your computer in true full screen, the way a game does: no browser, no tabs, no address bar. The whole screen is your Z desktop.

**Windows 10/11 · macOS 12 and later (Intel and Apple Silicon) · Linux (AppImage, DEB)**

## Download

Installers are on the [z-desktop-releases](https://github.com/orvalen-X/z-desktop-releases/releases) page (files only; this repo holds the code) and at [orvalen-official.com](https://orvalen-official.com).

| System | File |
| --- | --- |
| Windows | `Z-Setup.exe`: Z Setup, the small branded installer (about 7 MB). It always fetches the newest Z, checks its SHA-256 against the release's `SHA256SUMS.txt`, installs it for you only (no admin prompt) and opens it |
| Windows (plain) | `Z-Web-Setup-<version>.exe`: about 1 MB, downloads the right version for your PC while it installs |
| Windows (offline) | `Z-Setup-<version>.exe`: the full installer, for computers without a steady connection (Intel/AMD) |
| macOS | `Z-<version>-mac-universal.dmg` |
| Linux | `Z-<version>-linux-x86_64.AppImage` or `z-desktop_<version>_amd64.deb` |

## First launch

The app is not digitally signed yet, so the first launch shows a warning. Signing is coming. Until then, here is how to open it. You only do this once.

**Windows**
1. Open `Z-Web-Setup.exe`.
2. In the blue "Windows protected your PC" box, click **More info**.
3. Click **Run anyway**. Z installs and opens full screen.

If Windows says the app was blocked and offers no **Run anyway**, Smart App Control is on. It only allows signed apps, so this version can't be installed on that PC yet. Please don't turn Smart App Control off for this: the signed version will install normally.

**macOS**
1. Open the `.dmg` and drag **Z** into **Applications**.
2. Open Z. macOS says it can't verify the developer. Click **Done**.
3. Go to **System Settings → Privacy & Security**, click **Open Anyway**, then **Open**.

**Linux**
- AppImage: right-click the file → **Properties** → **Allow executing as program**, then open it.
- DEB (Ubuntu, Debian): double-click the file and choose **Install**, or run `sudo apt install ./z-desktop_<version>_amd64.deb`.

## Using it

- Z always opens in full screen. **F11** (on macOS also **Ctrl+Cmd+F**), or the full-screen button in Z's top bar, switches to a maximized window with a slim Z window bar, and back.
- On Windows, while Z is in full screen and has the focus (also when Z spans every display), the **Windows key** is Z's: it opens Z's launcher (Win+D, Win+E, Win+V and Win+Shift+S open Z's own desktop, files, clipboard history and screenshot; Win+Tab opens Z's desktops; Win+Ctrl+←/→ switch Z's desktops; other Win shortcuts do nothing inside Z, so Win+Space does not switch the typing language there: Alt+Shift does). **Alt+Tab**, **Alt+Shift** and the other common shortcuts stay Windows' (Alt is never taken). **Ctrl+Alt+Esc** leaves full screen, and **Ctrl+Alt+Del** always reaches Windows. Locking Windows (Win+L) locks Z too. Out of full screen, or when another app has the focus, the keys are Windows' as always.
- **Start with the computer:** off unless you turn it on (in the installer, or in Z). Z then opens in full screen when you sign in to your computer.
- On macOS and Linux, **Cmd+Tab** / **Alt+Tab** move between apps as usual.
- Links to other websites open in your normal browser.
- Each installer has a SHA256 checksum next to it, so you can check the download.
- **Updates:** on Windows and with the AppImage, Z first checks for a newer version each time it starts (a few seconds at most; no network or no answer and Z simply opens). When one is ready, a Z screen shows it before Z loads, centred on the main display (in span mode the other displays show the Z logo), with what's new in the person's language (from `notes/<version>.json`, which the release run puts in the release): **Update and open** installs it quietly and Z opens again by itself (on Windows, from 10% the screen is Z Setup's, which Z carries: it shows the install in the same design while Z is closed and closes the moment the new Z is on the screen; if the new version is not installed within 3 minutes it says so and opens the Z that is there), **Open without updating** opens Z and asks again next start. During work, new versions download in the background, and Z asks whether to restart now to install them. Nothing installs until you click "Restart now"; with "Later", Z asks again the next time it starts. On macOS and with the DEB, Z tells you when a new version is out and opens the download. Updates come only from the Releases page of orvalen-X/z-desktop-releases (until 0.4.7 they came from this repository's). Right-click the Z icon (or the Z menu on macOS) → **Check for updates** to check right away. On the first start after an update, once Z is open (never over the lock), a card says Z was updated successfully, with what is new and the fixes and security work of that version (packed in the app), and one button, **Continue**; it shows once per version and never again.
- Sign in with email and password, or with Google: the Google sign-in opens in your browser and comes back to the app (`src/browserSignin.js`).

## Release names

Each version has a name, shown in the window bar instead of a number: this one is **Z · DNA**. The number (`version` in `package.json`) stays for updates; the name is `zReleaseName`.

## What Z's page can ask the app

Only Z's own page (the top frame on orvalen.me, never an app frame inside it) gets `window.zDesktop`:
`fullscreen.get() / set(on) / toggle() / onChange(fn)`, `autostart.get() / set(on)`, and (api 2) `displays.list() / onChange(fn) / identify() / openSystemSettings()`. The display calls only read: which displays are connected, their size, scale, rotation and refresh rate. They never change the system, and display facts go only to Z's page on this computer. Api 3 adds extend: `displays.surface(id)` gives Z a one-time name (random, single use, 10 seconds) for one plain window that covers that display, and Z draws on it itself (one Z across all displays). Every other blank window stays refused, and the window cannot navigate or open windows. `displays.setMain(id)` moves Z's own window (and its Dock) to that display and remembers it on this computer. Api 4 adds extend, way A: `desks.set(on)` (Z's own window only) runs a whole Z on every extra display, with the same account and session, guarded like Z's own view; `display` tells each Z which display it runs on (`{ id, main }`). Those windows follow Z's own window in and out of full screen. Api 5 adds one lock for every display: `lock.set(locked, profile)` (Z's own window only) tells its lock state, and a Z on an extra display only shows it (`lock.get() / onChange(fn)`): it may ask Z's own window to lock (`lock.request()`, never to unlock) and tell it the person is working there (`lock.activity()`, at most once every 5 seconds). The state starts locked and goes back to locked when Z's own page reloads, crashes or closes. Api 6 adds moving windows between displays: `windows.send(spec)` hands a window a Z is letting go (app id, window key, title, plain-JSON params up to 32 KB, size, where it was held) to the Z on the display under the system cursor, which hears it with `windows.onReceive(fn)`, opens it there (only for the profile Z was unlocked by, which comes with it from the app) and answers with `windows.arrived(token, ok)`. The Z it left closes its own window only after that answer (no answer in 3 seconds: the window stays, and a later answer is told to close what it opened). One move at a time per Z, at most 5 a second. Never onto the sender's own display, never while Z is locked. Api 7 carries a window with the hand: when the cursor leaves a Z's page while it drags a window, `windows.drag(spec)` (the same checked description) starts a carry, and the app follows the system cursor itself. The Z on the display under the cursor hears `windows.onLive(fn)`: `enter` (open it under the hand), `follow` (where the cursor is now, about 60 a second), `leave` (close the copy: the cursor went back or on) and `land` (the hand let go there: answer with `windows.arrived(token, ok)`). `windows.drop(token, drop)` ends the carry; the Z it left closes its own window only after that answer (no answer in 3 seconds: the window stays and the copy closes). One carry per Z, at most 5 starts a second, at most 60 seconds each, never while Z is locked. Api 8 adds one Z across all displays (span mode, off by default, Windows and Linux on X11): `span.get()` says whether it is offered, chosen, and on in this run (`span.active` too, at once); `span.set(on)` (Z's own window only) saves the choice on this computer and starts Z again when the mode changes. In span mode Z's window, without a frame, covers every display (full screen, above the taskbars while Z has the focus) or every work area (out of full screen, with the window bar and its own minimize and close buttons at the top of the primary display; `span.bar` is that bar's height, which Z keeps free there), follows display changes, and no Z per display or blank display window is made. While Z's page loads (start, reload, sign-out) it covers the main display only, so its boot screen is centred there, and every other display shows the app's own Z logo (`src/boot.html`, a picture, no script); `span.ready()` (Z's own window only) tells the app the boot screen is gone, and after 60 seconds without it the page covers every display anyway. The way back never needs Z's page (it may be offline): the Windows taskbar menu of Z shows "Z on one display" while span mode is chosen, and `--one-display` (any system) turns it off at start or from a second start. Api 11 adds the app's own waiting update (after "Later" on the notice, O 29.11): `update.get()` gives `{ pending: null }` or the version that is ready (`version`, `from`, `name`, `fromName`, `mode`: `install` on Windows and the AppImage once downloaded and checked, `download` on macOS and the DEB once found, and its notes in Z's language), `update.onChange(fn)` hears it change, and `update.install()` opens the same update screen as the notice's "Update and open" (or the release page for `download`). Z shows it as a counter on its updates icon and a "Z for desktop" row in Settings › System updates. A restart never repeats one-time arguments (`--reset-permissions`, `--check-updates`, `--one-display`, `--autostart=`). Nothing else: no files, no system, no network.

## What the app does, and what it doesn't

This app is a small, focused window around [orvalen.me](https://orvalen.me). It contains no Z code; Z itself loads from the web and updates there.

- Only Z loads inside the window. Everything else opens in your browser.
- The page inside the window has no access to your files or your system.
- Camera, microphone and location: the first time Z asks, the app asks you. Your answer is remembered, and you can undo it any time: right-click the Z icon → **Reset permissions** (on macOS also in the Z menu). Other sites never get these.
- No tracking and no data collection by the app. It stores a few settings on your computer: the language you chose in Z, your camera, microphone and location answers, and an update notice you chose to skip. To look for updates it asks GitHub for the latest release; nothing about you is sent.

## Making a release

Only Orvalen can make a release: `main` and the `v*` tags are protected, and the release run waits for Orvalen's approval. Raise `version` in `package.json` and write what is new in `notes/<version>.json` (the same lines in he, en, es, ar and ru, 1 to 8 short lines each, and from 0.4.10 also `"fixes"`: the fixes and security work in the same five languages, short and plain; `npm run check` refuses the bump without them), merge to `main`, then run **Actions → Release → Run workflow** and approve it. It builds every installer and publishes them in one place only, z-desktop-releases, straight to live once Orvalen approves the run (O 29.11). The files are attached to a draft first and published at the end of the same step, so nobody sees a half-uploaded release; a run that stopped half-way leaves that draft, and running again removes it and starts over. Before publishing, the run checks that every installer, update file and checksum is there, and publishes nothing otherwise. Nothing is released in this repo any more: installs of 0.4.7 and older find the last version published here (0.4.9) and move on from there. The run writes to z-desktop-releases with the environment secret `Z_RELEASES_TOKEN`, a fine-grained token for that repo's contents only that expires every 90 days, so renew it before then: from that moment the download links and the apps' update check see the new version.

## Babi for desktop

The same base also makes Babi (babi.chat) in a normal window. Its installers are made from `src/products/babi.json`:
`npm run dist:babi:win`, `dist:babi:mac`, `dist:babi:linux` (files named `Babi-…`). Its version is
`productVersions.babi` in package.json, its "what is new" is `notes/babi/<version>.json` (five languages), and it is
released by the same Release workflow with product `babi`, only in the files-only repo `orvalen-X/babi-desktop-releases`
(secret `BABI_RELEASES_TOKEN`, environment `release`). Run from source: `npm run start:babi`.

## Build from source

Requires Node.js 22.

```bash
npm install
npm start            # run it
npm run start:babi   # run the Babi product from source (a normal window on babi.chat, src/products/babi.json)
npm run check        # quick checks
npm run dist:linux   # or dist:win, dist:mac (each on its own system)
npm run dist:setup   # Z Setup (dist/Z-Setup.exe), needs Go; builds on any system
```

Z Setup lives in `installer/` (Go and WebView2, the window engine built into Windows). Its flow is in `installer/setup.go` with no Windows code, so `go test ./...` runs it anywhere; the window is `installer/ui/index.html`.

---

Made by [Orvalen](https://orvalen-official.com).
