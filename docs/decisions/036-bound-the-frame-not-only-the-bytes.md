# Bound the frame, not only the bytes

Decision 034 bounds a shot's bytes: 1048576 after the base64 decode. The marketplace review of commit `d475ac6` (0.1.3) pointed out what that leaves. A JPEG's width and height are two 16-bit numbers in its frame header, and nothing ties them to the size of the file. A file of a few hundred bytes can declare 65535 by 65535. `jpegFromToolResult` in `src/paper-fetch.ts` read those numbers and stored the file whatever they said, and the big view in `Drawer.qml` had no `sourceSize`, so it asked Qt to decode every pixel the header claimed, inside the shell.

## The numbers

A frame is refused when either edge is longer than 4096 pixels, or when width times height is more than 8388608, 8 times 1024 times 1024. Paper caps a shot at 2000 pixels on the long edge (decision 026), so the most it sends is 2000 by 2000, 4000000 pixels. The edge bound is 2.05 times that edge and the pixel bound is 2.1 times that area. 8388608 pixels decode to 32 MB at four bytes each.

Both checks are needed. 4096 by 4096 passes the edge check and is 16777216 pixels.

## Where it is checked

`jpegFromToolResult` checks the frame after the byte bound and before the shot is returned, so `storeShot` never runs. That covers `shot` and the width-measuring call in `artboards`. The refusal is `bad-image`, the same as every other bound in decision 034. The last cached image stays, and no JPEG or sidecar is written.

`readArtboard` checks it again on the way out of the cache, and answers `unavailable` for a file whose frame is past the bound.

The drawer builds the image path from the state file without asking the helper, so a file that reached the cache some other way would still be handed to Qt. The big view now sets `sourceSize` to 4096 by 4096 and `fillMode` to `Image.Stretch`. `SHOT_EDGE_MAX` in `src/drawer-layout.js` holds that number and `src/drawer-layout.test.ts` fails if it differs from the helper's.

## Why Stretch

Measured on Qt 6.12.1 with `sourceSize` 4096 by 4096:

| file | Stretch | PreserveAspectFit |
| --- | --- | --- |
| 800 x 600 | 800 x 600 | 5461 x 4096 |
| 6000 x 3000 | 4096 x 2048 | 8192 x 4096 |
| 1000 x 9000 | 455 x 4096 | 4096 x 36864 |

Under `PreserveAspectFit` Qt scales the image to cover the requested size, up as well as down, so it is the opposite of a ceiling. Under `Stretch` an image inside the square decodes at its own size and a larger one is decoded down to fit, with its shape kept. `zoomFrame` already gives the image a rectangle of its own shape once it is measured, and nothing is painted before that, so Stretch distorts nothing.

## What this leaves

The small view keeps its `sourceSize.width` and `PreserveAspectFit`. It decodes at the width it draws, which is under 4096, and it only ever sees a file the helper stored. For a file planted in the cache by hand, Qt's own 256 MB allocation limit is what stops the decode there. Anything that can write to `~/.cache/paper-peek` can already do more than that.

`jpegSize` reads the first frame header. A second one is a decoder error, not a second size.

The byte bounds, the body cap and the deadline from decisions 032 to 034 are unchanged.

## Proof

A 65535 by 65535 frame is under the byte bound, comes back `bad-image`, and writes no JPEG and no sidecar. A frame 4097 wide and a frame 4097 tall do the same. 4096 by 2049 is inside both edges and over the pixel bound, and is refused. 4096 by 2048 stores, and so does 2000 by 1763, the capped shot in `docs/paper-mcp.md`. A stored shot overwritten on disk with a 65535 square frame is `unavailable` from `readArtboard`.

Every `src/*.test.ts` printed `ok`.
