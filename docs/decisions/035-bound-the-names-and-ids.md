# Bound the names and the ids Paper sends

The marketplace review of commit `5531d33` asked for a bound on text fields before they are cached or printed. Decision 034 bounded the shot's image and its note. The names and ids in `list_resources` and `get_basic_info` had no bound of their own. The 2097152 byte reply cap from decision 033 was the only limit, so one name could fill most of a reply, be written to the cache, and be handed to the drawer.

## The numbers

A project, folder, page or artboard name is refused when it is longer than 1024 characters. The longest name in the saved replies under `docs/paper-mcp-samples/` is 38 characters. 1024 is the same bound the shot's note has.

An id is refused when it is longer than 128 characters. A file id in the saved replies is 26 characters and a node id is five or six. An id names a cache file, and a file name on this system holds 255 bytes, so 128 plus `.json` fits.

## Refuse, not trim

A name over the bound fails the reply that carries it, as `bad-payload`. That is what an empty name already did. A trimmed name would be cached as if Paper had sent it. The bound is far enough above a real name that a real project does not meet it.

## What a refusal does

The reply is `bad-payload`. The list or catalog already in the cache stays and is served. Nothing new is written.

The same check runs when a cached file is read. A cached list or catalog with a name or id over the bound is treated as missing, and the next read asks Paper.

## What this leaves

The 8 second deadline from decision 032, the reply cap from decision 033 and the shot bounds from decision 034 are unchanged. `scripts/paper-probe` stays the sample recorder. This ships as 0.1.2, the first published version with decisions 032 to 035.

## Proof

A project name, page name and artboard name one character over the bound each fail as `bad-payload` and write no file. An id one character over the bound does the same. A name and an id at the bound load. A good list followed by a reply with an over-long name leaves the stored list byte for byte. A stored list and a stored page catalog with an over-long name are not served.

Every `src/*.test.ts` printed `ok`.
