# Verify the icon and the drawer

The verification skill still described the first bar: the words Paper Peek on
the left, and no drawer. The bar has been an icon since decision 006, it sits
with the status icons since decision 030, and the drawer has been the product
since decision 004. `drive bar-label` kept failing its OCR check on a correct
icon, and doctor refused any section other than `left`, which is no longer the
default and is not where this bar keeps the widget.

## What a pass is now

`drive bar-icon` crops the slot the bar actually reports, in whatever section
that is, and passes when the crop is a PNG and tiled clients did not move.
Tesseract still runs. Its output is evidence, not the pass rule, because the
mark is a private-use glyph and will not read as Paper Peek. The crop pad is
2 logical pixels. The old 24px pad was there to catch the last letter of the
label, and on an icon it takes in the next status icon.

`drive drawer` is the overlay. It looks for the layer namespace
`binaryfever-paper-peek`. It calls `open` only when that layer is absent, no
Paper Peek window is up, and `defaultMode` is not `dock`, then it calls
`close`. A drawer that was already open stays open. A docked tile is left
alone, because opening that window moves the other tiled windows and the
harness must not do that.

`drive bar-label` exits as a retired command.

## What is still not a drive

The big view, the project browser, and the dock exist, and a pass on the icon
or the drawer does not verify them. The big view takes the keyboard. The dock
tiles a window. The browser changes what the drawer is showing. The corner
float is gone, so it is not waiting on a drive.

The skill and the feature files are the recipe. This note is why the old
recipe was wrong, so a later edit does not put the words Paper Peek and the
left section back.
