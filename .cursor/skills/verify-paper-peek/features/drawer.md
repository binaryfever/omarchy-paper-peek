# Drawer

The drawer is the panel that slides in from the screen edge over the tiled windows and shows the current artboard. Clicking the bar icon opens it, and clicking the icon again closes it. The hotkey does the same from anywhere. Escape closes it. The panel stays below the bar, so the icon can still be clicked. Opening and closing it does not move tiled windows.

## Sub-features

- `drawer-open` shows the overlay while the rest of the windows stay where they are.
- `drawer-close` removes the overlay and leaves those windows where they are.
- `drawer-restore` means a drive that opened the drawer also closes it, and a drawer that was already open stays open.

## How to get to it (user POV)

- Click the bar icon. The drawer opens. Click the icon again and it closes.
- Press the toggle hotkey. The default is Super+Shift+H. The same chord closes it.
- With the drawer open, press Escape. The drawer closes.

## Driving it with verify-paper-peek

Preconditions:

- `verify-paper-peek doctor` prints `verdict: worth-driving` and `mark: icon`.
- The doctor output includes `plugin: binaryfever.paper-peek`, `enabled: true`, and `visible: true`.
- One monitor is at origin `0,0`.
- No window titled Paper Peek of class `org.quickshell` is open. That window is the dock, and this drive does not undock it.
- When the drawer is closed, `defaultMode` in `~/.config/paper-peek/settings.json` is `drawer` or the file is absent. `dock` means the next open tiles a window, and this drive refuses.

- **Check the instance.** Confirm the live shell is the one to look at. Run `.cursor/skills/verify-paper-peek/verify-paper-peek doctor`. Exit code 0. Stdout contains `verdict: worth-driving` and `visible: true`.
- **Open the drawer, or accept the one already open.** Run `.cursor/skills/verify-paper-peek/verify-paper-peek drive drawer`. Exit code 0. Stdout contains `result: pass`, `layer: binaryfever-paper-peek`, and a line `evidence:` followed by a directory path.
- **Confirm the overlay.** `layers-open.json` in the evidence directory names namespace `binaryfever-paper-peek`. When `opened_by_drive: yes`, `ipc-open.txt` contains `open`, `ipc-close.txt` contains `ok`, and `layers.json` does not name that namespace. When `restored: left-open`, `layers.json` still names it.
- **Confirm windows stayed put.** `clients-stable.txt` contains `unchanged`. `result.txt` contains `tiled_clients: unchanged`.
- **Confirm the drive put back what it opened.** `result.txt` contains `restored: yes` when this run opened the drawer, or `restored: left-open` when the drawer was already up.
- **Proof.** `result.txt` contains `feature: drawer`, `entry: overlay`, and `result: pass`.

## Gotchas

- This drive proves the overlay is mapped and that tiled windows did not move. It does not prove which artboard is on screen, and it does not read the footer. Connected, Not connected, and No artboard can all be showing on a passing run.
- The icon is not clicked and the hotkey is not pressed. The harness calls `open` and `close` so a drawer it opened can be closed without closing one the user already had open. A passing drawer drive is not proof of the click or of the hotkey.
- `defaultMode` `dock` ends the drive before `open`. Do not flip the setting to drawer to make the drive pass.
- A window titled Paper Peek ends the drive before `open`. Do not undock it by hand to make the drive pass.
- `open` on a plugin whose next open docks is supposed to be refused from the settings file. If a Paper Peek window appears anyway, the harness sends `undock` and fails. That undock is the recovery, not a dock test.
- The layer namespace is `binaryfever-paper-peek`. The earlier name `fmchale-paper-peek` is gone.
- The drawer animates for a fraction of a second. The harness waits up to 2 seconds for the namespace to appear and to disappear. A slower map is a failure, not a cue to restart the shell.
- Tiled clients are compared while the drawer is open and again after it closes. A move on either comparison fails the drive.
- The big view, the project browser, and the docked tile are separate paths. A drawer pass does not cover them. The harness does not call `zoom`, `browser`, or `dock`.
- The corner float is gone. Do not look for a second layer or a float geometry file.
- `scripts/paper-probe` talks to Paper and rewrites docs. It does not open this drawer.
- Cleanup must leave the evidence directory in place. Cleanup does not close a drawer the drive left open.
