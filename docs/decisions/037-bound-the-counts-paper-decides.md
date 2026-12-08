# Bound the counts Paper decides

Two marketplace reviews found the same kind of gap twice. The review of `5531d33` asked for a bound on the image, and decision 034 bounded its bytes. The review of `d475ac6` pointed out that the bytes did not bound the pixels, and decision 036 bounded the frame. Each fix answered the comment and not the question under it, which is: what does a reply from Paper get to decide the size of? This is the sweep of the rest of that list, done before 0.1.4 was published.

## What was already bounded

The reply's bytes (033), the image's bytes and the note (034), names and ids (035), the frame (036), the time one request may take (032), and the shot cache on disk (`cacheBudgetMb`). Every `Text` in `Drawer.qml` is `Text.PlainText`, so a name cannot carry markup that loads an image. The rows are a `ListView`, which builds only the rows on screen. `paperAddress` is checked in `src/settings.ts`.

## What was not

**How many rows a list holds.** Nothing counted them. The 2 MB body cap allowed tens of thousands of short ones. A list of projects, pages or artboards longer than 4096 is now `bad-payload`, and nothing is written. `LIST_MAX` in `src/paper-fetch.ts`.

**How many screenshots one listing asks for.** `fillMissingWidths` called `get_screenshot` once for every artboard that arrived without a width, one after another, each with its own 8 second deadline. A reply naming a thousand such artboards made a thousand calls, and the drawer's one command slot stayed taken for all of them, which is the thing decision 032 set out to stop. Measuring now stops after 16 calls or 8 seconds, whichever comes first. The artboards left over keep a null width. The catalog type already allowed that, and the drawer does not read the width. `MEASURE_MAX` and `MEASURE_BUDGET_MS`.

**How long `refresh.log` grows.** It gets a line for every check, one every two seconds while the drawer is open, and nothing ever removed one. On this machine it had reached 632808 bytes. Past 262144 bytes the older half is now dropped, on a line boundary. `LOG_BYTES_MAX`.

**Where a request ends up.** `fetch` followed redirects, so the address in the settings file was only where a request started. It now passes `redirect: "error"`, and a redirect is `paper-down`.

## What this leaves

The page and artboard catalogs under `~/.cache/paper-peek` are not swept. One is written each time the user browses into something new, each is at most the size of one reply, and Paper cannot cause one to be written on its own.

## Proof

A page of 21 artboards with no widths takes 16 screenshots, lists all 21, and leaves the last five with a null width. A list of 4096 artboards stores. Lists of 4097 artboards, pages and projects are each `bad-payload`, and no catalog is written. A log just past the bound is cut to its newer half by the next `watch`, starts on a whole line, and ends with the line that `watch` wrote.

Every `src/*.test.ts` printed `ok`.
