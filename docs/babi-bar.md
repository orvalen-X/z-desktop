# Babi's own title bar (Babi desktop L5)

O approved the bar on 23.12 at 21:21Z (way B: frame:false, our own buttons) and confirmed way B on 24.12.
Frozen canvas: `/mnt/project-files/babi-desktop/l5-titlebar/Main.dc.html` (artifact 5n3XhRnTZyksdSkRDApPu1).

## Flag

`src/products/babi.json` `"bar"`: `"system"` (the system's own title bar, today) or `"own"` (this bar).
It is `"own"` since Babi 0.1.3, after babi.chat left the strip free (z#1601). From source, `npm run start:babi -- --bar=own`
shows the bar while the flag is off. Z is always `"system"` (its window is full and has its own window bar).

## How it is built

- The window has no system frame (`frame: false`; a Mac keeps its three lights, `titleBarStyle: 'hidden'`).
- The page stays the window's own page (Babi 0.1.1: the system sizes it with the window, nothing jumps on maximize).
- The bar is a small local view (`src/babibar.html`, no preload, nothing from the network) over the page's top 40 px.
  A button asks by opening its own page with `?do=<word>`; every navigation there is refused, and only these words act
  (`src/babiBar.js` `barAction`): apps, menu, sidebar, back, forward, monitor, minimize, maximize, close.
- The whole bar moves the window (`-webkit-app-region: drag`); double-click maximizes, dragging to a screen edge and
  Win+arrows snap. Lost: only the Windows 11 snap flyout on hovering maximize.

## What babi.chat does (z repo, behind its own flag)

1. The user agent ends with `BabiBar/1` → leave the top 40 px free (nothing of the page under the bar) and paint
   that strip in the bar's colour: night `#1c1b1a`, day `#ecebe8`.
2. Set `<meta name="theme-color">` to the same colour, and change it when day/night changes. The bar follows only
   these two colours; any other theme colour (a brand colour before the page's code runs, none during a load) leaves
   the bar as it was. The app keeps the last one (`barNight` in its preferences file), so the window, the start
   screen and the bar open in it next time; before the page ever said one, the bar follows the system (O 27.12).
3. The sidebar and corner buttons: `window.addEventListener('babi-app-bar', (e) => ...)` with `e.detail.do` =
   `'sidebar'` (open/close the sidebar) or `'apps'` (the corner button opens and closes the apps list, O 28.12).
   Only babi.chat's own pages hear them; away from babi.chat the corner button shows the app's menu.
4. The live monitor button (E2, O 29.12; research team only): the page has no preload, so it says its monitor's state
   in one console line, `babi-app-bar monitor on|off|none` (z `appBar.js` `sayAppBarMonitor`). The app hears it only
   from babi.chat's own top frame; `on`/`off` show the button (on = orange glyph), `none` and every new page hide it.
   The app answers `{ do: 'monitor-here' }`, and only then does the page drop its own button in the chat header (an
   older app never answers, so the header keeps it). A press sends `{ do: 'monitor' }`; the page decides by itself.
5. Back/forward are the window's own history; the menu (reload, full screen, check for updates, quit) is the app's,
   on a right-click on the bar's buttons (since O 28.12; before, it was the corner button).

## Order

z-desktop PR (flag off) → babi.chat PR (flag off) → publish → one Babi release with `"bar": "own"`.
