---
name: verify-paper-peek
description: >-
  Drive the Paper Peek bar icon and drawer on the live Omarchy shell and
  capture proof. Use when changing BarWidget.qml, Drawer.qml, the plugin
  manifest, or bar placement, and before calling a Paper Peek UI task done.
---

# Verify Paper Peek

Paper Peek is an Omarchy shell plugin (`binaryfever.paper-peek`). The running app is a status icon on the bar and an overlay drawer. The icon is the bar font's artboard glyph (a frame with corner handles). Its colour follows the connection: accent for Connected, urgent for Not connected, muted for No artboard. The tooltip names that state. Clicking the icon toggles the drawer. `Drawer.qml` is the overlay.

The words `Paper Peek` are the drawer title and the docked window title. They are not painted on the bar.

The shell is the single long-lived `omarchy-shell` process for this Wayland display. A second shell would fight that process for the bar. Verification never starts one, never restarts the shell, and never enables, disables, moves, or removes the plugin. `omarchy plugin remove binaryfever.paper-peek` deletes the git checkout. Verification never writes `~/.config/paper-peek/settings.json`, `shell.json`, or Hyprland binds.

## Launch

There is no server to start and no data directory to seed. The icon colour is whatever the status file already says. Do not create `~/.cache/paper-peek/` and do not edit the status file to force a colour.

Ready means the live shell already shows the widget. Run doctor. `verdict: worth-driving` is the ready line. If doctor exits non-zero, stop. Do not run `omarchy restart shell`, `omarchy plugin enable`, or `qs` to make it ready.

The checkout and the installed plugin are the same real directory: `~/.config/omarchy/plugins/binaryfever.paper-peek`. `/home/fred/Projects/omarchy-paper-peek` is a symlink to it. Writes under that directory print `Local plugin changed, reloading: binaryfever.paper-peek` in `journalctl --user -t omarchy-shell`. The bar still paints the QML the shell last started with until someone restarts the shell. Verification does not restart it.

Teardown does not stop the shell. Run cleanup after a drive. Cleanup removes only scratch directories this harness created under `/tmp/paper-peek-verify`.

## Doctor

Doctor is read-only. It answers whether this live shell is the instance to drive.

```bash
.cursor/skills/verify-paper-peek/verify-paper-peek doctor
```

Run it from the plugin checkout. Exit 0 and a line `verdict: worth-driving` means:

- `WAYLAND_DISPLAY` is set and that socket exists.
- Exactly one `omarchy-shell-*.sock` exists under `XDG_RUNTIME_DIR` (or `/run/user/$UID` when that variable is unset). Zero or several is a refusal.
- `omarchy-shell shell ping` prints `ok`.
- The plugin directory exists, is not a symlink, and `omarchy plugin validate` on that path exits 0.
- `omarchy plugin list --json` includes `binaryfever.paper-peek` with `enabled` true and kind `bar-widget`. For this plugin, `enabled` means the widget is in the bar. `active: false` is normal. `active` is for bar options, not bar widgets.
- `omarchy-shell shell debugBarGeometry` includes the widget, `visible` true, with a non-zero size. The section is whatever the bar has. The manifest default is `right`. A user can move it, including into the tray. Doctor records that section. It does not require `left`.
- `hyprctl monitors -j` reports one monitor at origin `0,0`. Any other layout is a refusal, because the screenshot crop uses the geometry coordinates directly and that offset was checked only for an origin of `0,0`.

Doctor prints `mark: icon`. A refusal tells you the unmet condition. Do not satisfy it by changing the user's bar.

## Drive

The harness is `verify-paper-peek`. Two drives are mapped.

```bash
.cursor/skills/verify-paper-peek/verify-paper-peek drive bar-icon
.cursor/skills/verify-paper-peek/verify-paper-peek drive drawer
```

`drive bar-label` is retired. The bar no longer paints those words. The command exits with that reason and does not take a screenshot.

### Bar icon

The command runs doctor again. If doctor fails, it writes the refusal under the evidence directory and exits 1 without calling `grim`. If doctor passes, it:

1. Records tiled window positions from `hyprctl clients -j` (`floating != true`).
2. Records `debugBarGeometry` and the `binaryfever.paper-peek` slot.
3. Crops the slot with `grim -g`. The crop is the slot in logical pixels, plus 2px on each side when the slot allows it. The left and top pads drop to 0 at the origin. Those coordinates are what `grim` expects. The PNG is in physical pixels. Do not multiply the crop by the scale. `grim` is killed if it has not returned in 20 seconds.
4. Reads the crop with `tesseract <png> stdout --psm 7` and stores the text. The pass rule does not read that file. The glyph is a private-use codepoint, and tesseract will not return `Paper Peek`.
5. Records tiled window positions again. The diff must be empty.

Pass is exit 0, `result: pass` on stdout, `png: valid`, and `tiled_clients: unchanged`. The user-visible proof is the PNG. The geometry JSON is the placement, not a substitute for the picture.

### Drawer

The command runs doctor again. It then looks at Hyprland, and it only calls the plugin when the drawer is closed and opening it will not tile a window.

- A tiled or floating client of class `org.quickshell` titled `Paper Peek` means the dock is up. The drive stops. It does not call `undock`.
- A mapped layer namespace `binaryfever-paper-peek` means the drawer is already open. The drive records tiled clients and stops. It does not close a drawer it did not open.
- `defaultMode` `dock` in the settings file (the same file the plugin reads, including `PAPER_PEEK_SETTINGS`) means the next open would tile a window. The drive stops. It does not call `open`.
- Otherwise it calls `omarchy-shell binaryfever.paper-peek open`, waits up to 2 seconds for the layer namespace, checks tiled clients, then calls `close` and waits until the namespace is gone. A failure still sends `close`. If `open` tiles a Paper Peek window, the drive sends `undock` and fails.

Pass is exit 0, `result: pass`, `layer: binaryfever-paper-peek`, and `tiled_clients: unchanged`. `opened_by_drive: yes` and `restored: yes` mean this run opened the drawer and closed it. `opened_by_drive: no` and `restored: left-open` mean the drawer was already open and was left open. The layer namespace is the compositor's record of the overlay. This drive does not screenshot the artboard, and a mapped layer does not prove a JPEG is on screen.

`scripts/paper-probe` is not a drive. It calls Paper's `get_basic_info`, which opens a background tab, and it rewrites `docs/paper-mcp.md`.

## Evidence

Each drive creates a new directory:

`~/.local/state/paper-peek/verify-evidence/<UTC-timestamp>-<pid>/`

Override the root with `XDG_STATE_HOME` (`$XDG_STATE_HOME/paper-peek/verify-evidence`). The path is outside the plugin tree so a screenshot does not trip the shell's plugin watcher.

Stdout names the directory with `evidence:`. A passing bar-icon drive writes:

- `doctor.txt` — doctor output, including `verdict: worth-driving` and `mark: icon`
- `plugin.json` — the list entry for `binaryfever.paper-peek`
- `geometry.json` — full bar geometry at capture time
- `widget.json` — the Paper Peek slot (`visible` true, and the section the bar reported)
- `crop.txt` — the `grim -g` argument
- `bar-icon.png` — the cropped slot
- `bar-icon.ocr.txt` — tesseract stdout, stored and not judged
- `clients-before.json` and `clients-after.json` — tiled clients (`address`, `class`, `at`, `size`)
- `clients-stable.txt` — `unchanged`
- `result.txt` — `feature: bar-icon`, `entry: top-bar`, `png: valid`, `tiled_clients: unchanged`, `result: pass`

A passing drawer drive writes `doctor.txt`, `plugin.json`, `default-mode.txt`, `layers-open.json` (the mapped overlay), `layers.json` (the last read), the client JSON pair, `clients-stable.txt`, and `result.txt` with `feature: drawer`, `entry: overlay`, `layer: binaryfever-paper-peek`, and `result: pass`. When the drive opened the drawer it also writes `ipc-open.txt` (`open`) and `ipc-close.txt` (`ok`), and the last `layers.json` does not name the namespace. When the drawer was already open, both layer files name it.

A failure still leaves that directory. `result.txt` says `result: fail` and a `reason:` line. Keep it.

There is no accessibility tree for this widget. Do not look for an ARIA snapshot. The bar PNG is the visible proof for the icon. The layer namespace plus the client JSON pair is the proof for the drawer. A capture must not move tiled windows.

## Cleanup

```bash
.cursor/skills/verify-paper-peek/verify-paper-peek cleanup
```

Cleanup deletes leftover `/tmp/paper-peek-verify/<run-id>` directories that contain `owned-by-verify-paper-peek`. A finished drive already removes its own scratch. Cleanup never deletes `~/.local/state/paper-peek/verify-evidence`, never signals `omarchy-shell`, and never edits `shell.json`.

After cleanup, the `evidence:` directory from the drive must still exist. If it does not, cleanup is wrong.

## Helpers

The harness is one executable:

`.cursor/skills/verify-paper-peek/verify-paper-peek`

Invoke it from the plugin checkout with the commands in Launch, Drive, and Cleanup. There is no other helper.

## Not in the map

Do not add a passing result for a path the map does not list. These behaviors exist. They have no drive, so a bar-icon or drawer pass does not verify them.

- The big view (zoom). A click on the artboard, the expand control, or Space covers the monitor. `omarchy-shell binaryfever.paper-peek zoom` toggles it. That surface takes exclusive keyboard focus. The harness does not call `zoom`.
- The project browser. Return, or `omarchy-shell binaryfever.paper-peek browser`, opens it inside the drawer. The harness does not call `browser`.
- The docked tile. `omarchy-shell binaryfever.paper-peek dock` opens a window titled `Paper Peek` and Hyprland tiles it, which moves the other windows. The harness does not call `dock` or `undock`.
- The hotkey `SUPER + SHIFT + H` (or the chord in settings). The drawer drive uses `open` and `close` so it can put back a drawer it opened. It does not synthesize the key.
- Settings. Saving `drawerSide` moves an open drawer. The harness only reads the file, to see whether the next open would dock.
- The corner float. It was removed. `F` in the drawer does nothing. There is no `layout` IPC method.

Also out of bounds:

- `scripts/paper-probe` captures Paper MCP samples. It is not the bar or the drawer.
- Reading `text:` out of `BarWidget.qml`, or the words in `statusWord`, is not proof of what the bar shows. The shell may still be running an older QML.
- The status file under `~/.local/state/paper-peek/` is not a picture of the icon.

## Feature map

Read [features/README.md](features/README.md) before a drive, then follow the feature file. Two features are mapped: the bar icon, and the drawer overlay.
