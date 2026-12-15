# Bar icon

The bar icon is an artboard-frame mark on the bar. A fresh install places it on the right, with the other status icons. Its colour is the connection: the theme accent when Paper is connected, urgent when an artboard is picked and Paper is not answering, and muted when nothing has been picked. The tooltip reads Connected, Not connected, or No artboard. Clicking the icon toggles the drawer. Looking at the icon does not open a panel and does not move tiled windows.

## Sub-features

- `bar-placed` shows the Paper Peek slot on the bar, in the section the bar already uses.
- `bar-icon` shows the artboard-frame mark in that slot.
- `bar-state` is the colour and the tooltip. This drive photographs the slot. It does not hover, so the tooltip is not in the crop.

## How to get to it (user POV)

- Look at the bar. The icon is already there. There is no click, menu item, or hotkey for seeing it.

## Driving it with verify-paper-peek

Preconditions:

- `verify-paper-peek doctor` prints `verdict: worth-driving` and `mark: icon`.
- The doctor output includes `plugin: binaryfever.paper-peek`, `enabled: true`, `visible: true`, and a `section:` line. The section is `left`, `right`, `center`, or `tray`, whichever the bar has. `left` is not required.
- `active: false` in that output still counts as worth driving.
- One monitor is at origin `0,0`.

- **Check the instance.** Confirm the live shell is the one to look at. Run `.cursor/skills/verify-paper-peek/verify-paper-peek doctor`. Exit code 0. Stdout contains `verdict: worth-driving`, `mark: icon`, and `visible: true`.
- **Look at the icon.** Look at the Paper Peek slot on the bar. Run `.cursor/skills/verify-paper-peek/verify-paper-peek drive bar-icon`. Exit code 0. Stdout contains `result: pass` and a line `evidence:` followed by a directory path.
- **Confirm the picture.** Open `bar-icon.png` in the evidence directory. `result.txt` in that directory contains `png: valid`. `bar-icon.ocr.txt` is stored beside it and is not the pass rule.
- **Confirm placement.** Read the slot recorded with the crop. `widget.json` in the evidence directory has `"id": "binaryfever.paper-peek"` and `"visible": true`. Its `section` matches the `section:` line in `result.txt`.
- **Confirm windows stayed put.** Compare tiled clients from before and after the crop. `clients-stable.txt` in the evidence directory contains `unchanged`. `result.txt` contains `tiled_clients: unchanged`.
- **Proof.** The drive writes the files above. `result.txt` contains `feature: bar-icon`, `entry: top-bar`, and `result: pass`.

## Gotchas

- The bar does not paint the words Paper Peek. A pass used to require those words in the OCR file. That check fails on the icon, including a correct one.
- The mark is the bar font's artboard glyph, a frame with handles at the corners. A green circle and a framed picture are earlier marks. Judge the PNG, not a memory of either.
- The tooltip is drawn on hover. This drive does not hover, so Connected, Not connected, and No artboard will not appear in the crop.
- The manifest default section is `right`. The bar on this machine may have moved the widget, including into the tray. Drive the section `widget.json` reports. Leave the widget where it is.
- A slot that is present and not visible ends the drive. That is the result when the icon sits in a collapsed tray. Do not expand the tray and do not move the widget.
- `active: false` in `omarchy plugin list` does not mean the icon is hidden. `enabled: true` means the widget is on the bar.
- `grim -g` takes logical coordinates. Multiplying the slot by the monitor scale crops the wrong place.
- The crop is the slot plus 2 logical pixels, and the pad is dropped at the origin. A wider pad includes the next status icon.
- `grim` is stopped after 20 seconds. A timeout is a capture failure, often a locked session. Leave the shell running.
- The geometry x position changes when the icons beside the slot change width. Read `geometry:` from doctor or `widget.json` from the drive. Do not reuse a previous x.
- `omarchy plugin validate /home/fred/Projects/omarchy-paper-peek` fails because that path is a symlink. The harness validates `~/.config/omarchy/plugins/binaryfever.paper-peek`.
- Saving a file under the plugin directory reloads the plugin record. It does not by itself repaint the icon. Verification does not restart the shell to force a repaint.
- Reading the glyph out of `BarWidget.qml`, or the status word out of `~/.local/state/paper-peek/status`, is not proof that the bar shows the icon.
- `scripts/paper-probe` talks to Paper and rewrites docs. It does not show the bar.
- `drive bar-label` is retired and exits without a screenshot.
- Cleanup must leave the evidence directory in place. A missing PNG after cleanup means the run failed.
