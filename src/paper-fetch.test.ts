import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  artboardChosen,
  fetchArtboard,
  listArtboards,
  listPages,
  listProjects,
  parseFileId,
  parseNodeId,
  parsePageId,
  peekStatus,
  ID_MAX,
  IMAGE_BYTES_MAX,
  IMAGE_DATA_MAX,
  LIST_MAX,
  LOG_BYTES_MAX,
  MEASURE_MAX,
  NAME_MAX,
  NOTE_MAX,
  PAPER_REQUEST_DEADLINE_MS,
  REPLY_BYTE_CAP,
  SHOT_EDGE_MAX,
  SHOT_PIXELS_MAX,
  readArtboard,
  readProjects,
  reportStatus,
  run,
  scriptedPaper,
  type ArtboardTarget,
} from "./paper-fetch.ts"
import { projectRows } from "./peek-memory.ts"

function pushSegment(out: number[], marker: number, payload: number[]): void {
  out.push(0xff, marker)
  const len = payload.length + 2
  out.push((len >> 8) & 0xff, len & 0xff)
  out.push(...payload)
}

function makeMinimalJpeg(width: number, height: number): Uint8Array {
  const bytes: number[] = [0xff, 0xd8]
  const app0 = [
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]
  pushSegment(bytes, 0xe0, app0)
  const sof = [
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x11,
    0x00,
  ]
  pushSegment(bytes, 0xc0, sof)
  const sos = [0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]
  pushSegment(bytes, 0xda, sos)
  bytes.push(0xff, 0xd9)
  return Uint8Array.from(bytes)
}

const FILE = "01M3NSDXNCKM0QFAGTRH3BF0CC"
const NODE = "BN1-0"
const NOTE = "Note: Image was resized to 2000x1763px to fit size limits."

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    console.error(`assert failed: ${message}`)
    process.exit(1)
  }
}

function ids(): ArtboardTarget {
  const fileId = parseFileId(FILE)
  const nodeId = parseNodeId(NODE)
  assert(fileId !== null && nodeId !== null, "fixture ids parse")
  return { fileId, nodeId }
}

function listPayload(open: boolean, parentId?: string, updatedAt?: number): unknown {
  const file: Record<string, unknown> = open
    ? { id: FILE, name: "Audiol", type: "file", open: true, active: false }
    : { id: FILE, name: "Audiol", type: "file" }
  if (parentId !== undefined) file.parentId = parentId
  if (updatedAt !== undefined) file.updatedAt = updatedAt
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          resources: [file],
        }),
      },
    ],
  }
}

function basicPayload(body: unknown): unknown {
  return {
    content: [
      { type: "text", text: JSON.stringify({ file: { id: FILE, name: "Audiol" } }) },
      { type: "text", text: JSON.stringify(body) },
    ],
  }
}

function shotPayload(jpeg: Uint8Array, note: string | null): unknown {
  const content: unknown[] = [
    { type: "image", mimeType: "image/jpeg", data: Buffer.from(jpeg).toString("base64") },
  ]
  if (note !== null) content.push({ type: "text", text: note })
  return { content }
}

// Every scratch directory this file makes goes on one list, and the list is
// emptied in the finally below. A test that made its own and forgot left it in
// /tmp for good: 336 of them had piled up before this.
const scratch: string[] = []

async function scratchDir(prefix: string): Promise<string> {
  const made = await mkdtemp(join(tmpdir(), prefix))
  scratch.push(made)
  return made
}

async function clearScratch(): Promise<void> {
  while (scratch.length > 0) {
    const path = scratch.pop()
    if (path !== undefined) await rm(path, { recursive: true, force: true })
  }
}

async function runTests(): Promise<void> {
  const root = fileURLToPath(new URL("..", import.meta.url))
  const dir = await scratchDir("paper-fetch-")
  const jpeg = makeMinimalJpeg(8, 6)
  const target = ids()
  const previousLog = process.env.PAPER_PEEK_LOG
  const previousSettings = process.env.PAPER_PEEK_SETTINGS
  process.env.PAPER_PEEK_LOG = join(dir, "refresh.log")
  process.env.PAPER_PEEK_SETTINGS = join(dir, "missing-settings.json")
  try {
    let shots = 0
    let seenFile = ""
    let seenNode = ""
    let seenScale = 0
    let open = true
    const source = scriptedPaper({
      cacheDir: dir,
      listResources: () => listPayload(open),
      screenshot: (asked) => {
        shots += 1
        seenFile = asked.fileId
        seenNode = asked.nodeId
        seenScale = asked.scale
        return shotPayload(jpeg, NOTE)
      },
    })
    const first = await fetchArtboard(source, target)
    assert(first.kind === "fresh", "open inactive file returns a fresh shot")
    assert(first.image.note === NOTE, "note is the text block after the image")
    assert(first.image.width === 8 && first.image.height === 6, "size comes from the JPEG frame")
    assert(first.image.byteLength === jpeg.byteLength, "byte length matches the JPEG")
    assert(
      first.image.imagePath.endsWith(`shots/${FILE}/${NODE}.jpg`),
      "path includes the file id and the node id",
    )
    assert(seenFile === FILE && seenNode === NODE, "screenshot request uses the file id and node id")
    // The big view draws this several times larger than the drawer does, and
    // one fetch has to serve both.
    assert(seenScale === 2, "a shot is asked for at twice the artboard's size")
    const bytes = await readFile(first.image.imagePath)
    assert(bytes[0] === 0xff && bytes[1] === 0xd8, "stored file is a JPEG")
    assert(shots === 1, "one screenshot call for the open file")

    open = false
    const second = await fetchArtboard(source, target)
    assert(second.kind === "cached" && second.reason === "file-closed", "closed file does not refresh")
    assert(second.image.imagePath === first.image.imagePath, "closed file keeps the stored JPEG")
    assert(shots === 1, "closed file does not call get_screenshot")
    const stored = await readArtboard(source, target)
    assert(stored.kind === "cached" && stored.image.imagePath === first.image.imagePath, "readArtboard is the stored JPEG")
    const projects = await readProjects(source)
    assert(projects.kind === "cached", "the list was stored")
    assert(projects.index.resources[0]?.kind === "closed-file", "stored list shows the file closed")

    const textThenImage = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-order-"),
      listResources: () => listPayload(true),
      screenshot: () => ({
        content: [
          { type: "text", text: "prelude" },
          { type: "image", mimeType: "image/jpeg", data: Buffer.from(jpeg).toString("base64") },
        ],
      }),
    })
    const ordered = await fetchArtboard(textThenImage, target)
    assert(ordered.kind === "fresh" && ordered.image.note === null, "text before the image is not the note")

    let folderShots = 0
    const folderId = parseFileId("01M3FSZV4GNV5WV4WPRBS76WRB")
    assert(folderId !== null, "folder id parses as a file id alphabet")
    const folderSource = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-folder-"),
      listResources: () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              resources: [{ id: "01M3FSZV4GNV5WV4WPRBS76WRB", name: "Projects", type: "folder" }],
            }),
          },
        ],
      }),
      screenshot: () => {
        folderShots += 1
        return shotPayload(jpeg, null)
      },
    })
    const folderShot = await fetchArtboard(folderSource, { fileId: folderId, nodeId: target.nodeId })
    assert(folderShot.kind === "unavailable" && folderShot.reason === "not-a-file", "a folder is not a screenshot target")
    assert(folderShots === 0, "a folder does not call get_screenshot")

    const downDir = await scratchDir("paper-fetch-down-")
    const seeded = scriptedPaper({
      cacheDir: downDir,
      listResources: () => listPayload(true),
      screenshot: () => shotPayload(jpeg, null),
    })
    const seededShot = await fetchArtboard(seeded, target)
    assert(seededShot.kind === "fresh", "seed a JPEG before Paper goes down")
    const down = scriptedPaper({
      cacheDir: downDir,
      listResources: () => {
        throw new Error("connection refused")
      },
      screenshot: () => {
        throw new Error("should not run")
      },
    })
    const downShot = await fetchArtboard(down, target)
    assert(downShot.kind === "cached" && downShot.reason === "paper-down", "Paper down returns the stored JPEG")

    const empty = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-empty-"),
      listResources: () => {
        throw new Error("connection refused")
      },
    })
    const missing = await fetchArtboard(empty, target)
    assert(missing.kind === "unavailable" && missing.reason === "paper-down", "Paper down with no JPEG is unavailable")
    const listed = await listProjects(empty)
    assert(listed.kind === "unavailable" && listed.reason === "paper-down", "projects reports Paper down")

    const script = fileURLToPath(new URL("../scripts/paper-fetch", import.meta.url))
    const badArgs = spawnSync(script, ["shot"], { encoding: "utf8" })
    assert(badArgs.status === 3 && badArgs.stderr === "bad-args\n", "bad argv exits 3")
    const badId = spawnSync(script, ["shot", "--file", "../x", "--node", NODE], { encoding: "utf8" })
    assert(badId.status === 3 && badId.stderr === "bad-id\n", "a path id exits 3")

    const qml = await qmlFiles(root)
    assert(qml.length > 0, "the plugin has a qml file")
    for (const path of qml) {
      const text = await readFile(path, "utf8")
      assert(!text.includes("29979"), `${path} does not name the Paper port`)
      assert(!text.includes("list_resources"), `${path} does not name list_resources`)
      assert(!text.includes("get_screenshot"), `${path} does not name get_screenshot`)
      assert(!text.includes("get_basic_info"), `${path} does not name get_basic_info`)
    }
    const drawer = await readFile(join(root, "Drawer.qml"), "utf8")
    assert(!drawer.includes("resolve-project"), "browsing a project does not ask Paper to resolve it")
    assert(
      drawer.includes('["browser", "pages", target.fileId]'),
      "picking a project lists that project's cached pages",
    )
    assert(drawer.includes("Qt.Key_Return"), "Enter on the shot opens the browser")

    const pageId = parsePageId("p-3-0")
    assert(pageId !== null, "page id parses")
    const catalogDir = await scratchDir("paper-fetch-catalog-")
    let infoCalls = 0
    let widthShots = 0
    const widthScales: number[] = []
    const catalog = scriptedPaper({
      cacheDir: catalogDir,
      listResources: () => listPayload(true, "01M3FSZV4GNV5WV4WPRBS76WRB"),
      basicInfo: (asked) => {
        infoCalls += 1
        if (asked.pageId === undefined) {
          return basicPayload({
            pages: [
              { type: "divider", id: "d-1", name: "Group" },
              { type: "page", id: "p-3-0", name: "Screens" },
              { type: "page", id: "p-1-0", name: "Page 1" },
            ],
          })
        }
        return basicPayload({
          pageId: asked.pageId,
          artboards: [
            { id: NODE, name: "Tokens", width: null, height: null },
            { id: "QPO-0", name: "Library", width: 2160, height: 400 },
          ],
        })
      },
      screenshot: (asked) => {
        widthShots += 1
        widthScales.push(asked.scale)
        return shotPayload(jpeg, null)
      },
    })
    const pages = await listPages(catalog, target.fileId, false)
    assert(pages.kind === "fresh", "first pages read writes the catalog")
    if (pages.kind === "fresh") {
      assert(pages.catalog.pages.length === 2, "dividers are not pages")
      assert(pages.catalog.pages[0]?.order === 0 && pages.catalog.pages[0]?.name === "Screens", "order follows the page list")
      assert(pages.catalog.pages[1]?.id === "p-1-0" && pages.catalog.pages[1]?.order === 1, "second page keeps its place")
    }
    const pagesAgain = await listPages(catalog, target.fileId, false)
    assert(pagesAgain.kind === "cached", "a second pages read uses the file")
    assert(infoCalls === 1, "a second pages read does not call Paper")
    const pageBytes = await readFile(join(catalogDir, "pages", `${FILE}.json`))
    const refreshed = await listPages(catalog, target.fileId, true)
    assert(refreshed.kind === "fresh" && infoCalls === 2, "--refresh calls Paper again")
    const downPages = scriptedPaper({
      cacheDir: catalogDir,
      listResources: () => {
        throw new Error("connection refused")
      },
      basicInfo: () => {
        throw new Error("connection refused")
      },
    })
    const closedPages = await listPages(downPages, target.fileId, false)
    assert(closedPages.kind === "cached", "Paper closed still serves a page cache without a call")
    const sameBytes = await readFile(join(catalogDir, "pages", `${FILE}.json`))
    assert(Buffer.from(pageBytes).equals(Buffer.from(sameBytes)), "Paper closed leaves the page file in place")
    const beforeFailedRefresh = await readFile(join(catalogDir, "pages", `${FILE}.json`))
    const refreshDown = await listPages(downPages, target.fileId, true)
    assert(refreshDown.kind === "unavailable" && refreshDown.reason === "paper-down", "refresh reports Paper down")
    const afterFailedRefresh = await readFile(join(catalogDir, "pages", `${FILE}.json`))
    assert(
      Buffer.from(beforeFailedRefresh).equals(Buffer.from(afterFailedRefresh)),
      "a failed refresh leaves the page file",
    )
    const missingPages = await listPages(
      scriptedPaper({
        cacheDir: await scratchDir("paper-fetch-pages-down-"),
        listResources: () => {
          throw new Error("connection refused")
        },
        basicInfo: () => {
          throw new Error("connection refused")
        },
      }),
      target.fileId,
      false,
    )
    assert(missingPages.kind === "unavailable" && missingPages.reason === "paper-down", "pages with no cache exits unavailable when Paper is closed")

    const boards = await listArtboards(catalog, target.fileId, pageId, false)
    assert(boards.kind === "fresh", "first artboard read writes the catalog")
    if (boards.kind === "fresh") {
      assert(boards.catalog.artboards[0]?.name === "Tokens" && boards.catalog.artboards[0]?.width === 8, "a missing width comes from the JPEG")
      assert(boards.catalog.artboards[1]?.width === 2160, "a measured width stays the Paper width")
    }
    assert(widthShots === 1, "only the unmeasured artboard is screenshotted")
    // Measuring asks a different question from drawing: it wants the
    // artboard's own width, which is the number Paper answers at 1.
    assert(widthScales[0] === 1, "the measuring call stays at the artboard's own size")
    const boardsAgain = await listArtboards(catalog, target.fileId, pageId, false)
    assert(boardsAgain.kind === "cached" && widthShots === 1 && infoCalls === 3, "a second artboard read does not call Paper")

    const shot = await fetchArtboard(catalog, target)
    assert(shot.kind === "fresh", "an open file still screenshots")
    const sidecar = JSON.parse(
      await readFile(join(catalogDir, "shots", FILE, `${NODE}.json`), "utf8"),
    ) as { name: string; file: string; page: string; timestamp: string; scale: number }
    assert(sidecar.name === "Tokens" && sidecar.file === FILE && sidecar.page === "p-3-0", "the shot record names the cached artboard")
    assert(Number.isFinite(Date.parse(sidecar.timestamp)), "the shot record has a timestamp")
    assert(sidecar.scale === 2, "the shot record says what scale was asked for")

    const withFolder = await listProjects(catalog)
    assert(withFolder.kind === "fresh", "projects lists the scripted file")
    if (withFolder.kind === "fresh") {
      const file = withFolder.index.resources.find((item) => item.kind !== "folder" && item.id === FILE)
      assert(file !== undefined && file.kind !== "folder" && file.folder === "01M3FSZV4GNV5WV4WPRBS76WRB", "a project records its folder")
    }

    const cli = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-cli-"),
      listResources: () => listPayload(false),
      basicInfo: () => {
        throw new Error("pages must not call Paper when the cache is absent and we only check argv")
      },
    })
    const badPage = await run(["pages", "../x"], cli)
    assert(badPage === 3, "a path page id exits 3")
    const positional = await run(["shot", FILE, NODE], catalog)
    assert(positional === 0, "shot accepts a file id and a node id")

    assert(peekStatus(true, true) === "live", "Paper up with an artboard is live")
    assert(peekStatus(false, true) === "not-live", "Paper down with an artboard is not live")
    assert(peekStatus(true, false) === "off", "no artboard is off even when Paper is up")
    assert(peekStatus(false, false) === "off", "no artboard is off when Paper is down")
    const chosen = JSON.stringify({ fileId: FILE, pageId: "p-1-0", nodeId: NODE })
    assert(artboardChosen(chosen), "a current artboard counts as chosen")
    assert(!artboardChosen(""), "an empty current file is not an artboard")
    assert(!artboardChosen("{"), "broken current json is not an artboard")
    let statusCalls = 0
    const idle = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-status-off-"),
      listResources: () => {
        statusCalls += 1
        return listPayload(true)
      },
    })
    assert((await reportStatus(idle, "")) === "off", "no artboard reports off")
    assert(statusCalls === 0, "off does not call Paper")
    const up = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-status-live-"),
      listResources: () => listPayload(true),
    })
    assert((await reportStatus(up, chosen)) === "live", "a reachable Paper reports live")
    const closed = scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-status-down-"),
      listResources: () => {
        throw new Error("connection refused")
      },
    })
    assert((await reportStatus(closed, chosen)) === "not-live", "an unreachable Paper reports not-live")

    const statusRoot = await scratchDir("paper-fetch-status-cli-")
    const statusFile = join(statusRoot, "status")
    const currentFile = join(statusRoot, "current.json")
    const statusCache = await scratchDir("paper-fetch-status-cache-")
    const offCli = spawnSync(script, ["status"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PAPER_PEEK_STATE: join(statusRoot, "missing.json"),
        PAPER_PEEK_STATUS: statusFile,
        PAPER_PEEK_CACHE: statusCache,
      },
    })
    assert(offCli.status === 0 && offCli.stdout === "off\n", "status with no artboard prints off")
    assert((await readFile(statusFile, "utf8")) === "off\n", "status writes the off word")
    await writeFile(currentFile, chosen)
    const downCli = spawnSync(script, ["status"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PAPER_PEEK_STATE: currentFile,
        PAPER_PEEK_STATUS: statusFile,
        PAPER_PEEK_CACHE: statusCache,
        PAPER_MCP_URL: "http://127.0.0.1:9/mcp",
      },
    })
    assert(downCli.status === 0 && downCli.stdout === "not-live\n", "status with Paper closed prints not-live")
    assert((await readFile(statusFile, "utf8")) === "not-live\n", "status writes the not-live word")
    const cacheNames = await readdir(statusCache)
    assert(!cacheNames.includes("projects.json"), "status does not write the project cache")

    const watchDir = await scratchDir("paper-fetch-watch-")
    const watchLog = join(watchDir, "refresh.log")
    process.env.PAPER_PEEK_LOG = watchLog
    let watchShots = 0
    let stamp = 1790658894817
    const watched = scriptedPaper({
      cacheDir: watchDir,
      listResources: () => listPayload(true, undefined, stamp),
      screenshot: () => {
        watchShots += 1
        return shotPayload(jpeg, null)
      },
    })
    const changed = await run(["watch", FILE, NODE], watched)
    assert(changed === 0, "watch exits 0")
    assert(
      (await readFile(watchLog, "utf8")) === `check ${FILE} ${NODE} changed\n`,
      "a new file stamp is logged as changed",
    )
    assert(watchShots === 0, "a check does not call get_screenshot")
    assert(!(await readdir(watchDir)).includes("projects.json"), "a check does not write projects.json")
    const fetched = await run(["shot", FILE, NODE], watched)
    assert(fetched === 0 && watchShots === 1, "the shot after a change calls get_screenshot once")
    const watchSidecar = JSON.parse(
      await readFile(join(watchDir, "shots", FILE, `${NODE}.json`), "utf8"),
    ) as { updatedAt?: number }
    assert(watchSidecar.updatedAt === stamp, "the shot record stores the file stamp")
    const quiet = await run(["watch", FILE, NODE], watched)
    assert(quiet === 0 && watchShots === 1, "the same stamp does not fetch again")
    const quietLines = (await readFile(watchLog, "utf8")).trim().split("\n")
    assert(quietLines.filter((line) => line.startsWith("fetch ")).length === 1, "one fetch for one stamp change")
    assert(quietLines.at(-1) === `check ${FILE} ${NODE} unchanged`, "the same stamp is logged as unchanged")
    stamp += 1
    const moved = await run(["watch", FILE, NODE], watched)
    assert(moved === 0 && watchShots === 1, "a moved stamp is still only a check")
    assert(
      (await readFile(watchLog, "utf8")).trim().endsWith(`check ${FILE} ${NODE} changed`),
      "a moved stamp is logged as changed",
    )
    // Every artboard cached before the plugin asked for 2x is soft in the big
    // view, and its file has not been touched, so Paper reports nothing. The
    // scale on the sidecar is the only thing that can get it replaced, and it
    // has to settle after one refetch rather than fetching on every check.
    const staleDir = await scratchDir("paper-fetch-stale-")
    process.env.PAPER_PEEK_LOG = join(staleDir, "refresh.log")
    const staleStamp = 1790658894999
    let staleShots = 0
    const staleShotDir = join(staleDir, "shots", FILE)
    await mkdir(staleShotDir, { recursive: true })
    await writeFile(join(staleShotDir, `${NODE}.jpg`), jpeg)
    await writeFile(
      join(staleShotDir, `${NODE}.json`),
      JSON.stringify({
        name: "Tokens",
        file: FILE,
        page: "p-3-0",
        timestamp: new Date().toISOString(),
        note: null,
        byteLength: jpeg.byteLength,
        scale: 1,
        updatedAt: staleStamp,
      }),
    )
    const stale = scriptedPaper({
      cacheDir: staleDir,
      listResources: () => listPayload(true, undefined, staleStamp),
      screenshot: () => {
        staleShots += 1
        return shotPayload(jpeg, null)
      },
    })
    const staleCheck = await run(["watch", FILE, NODE], stale)
    assert(staleCheck === 0, "a check over a 1x shot exits 0")
    assert(
      (await readFile(join(staleDir, "refresh.log"), "utf8")).trim().endsWith(`check ${FILE} ${NODE} changed`),
      "a shot cached at 1x is changed even though the file stamp matches",
    )
    assert(staleShots === 0, "the check itself does not fetch")
    const staleFetch = await run(["shot", FILE, NODE], stale)
    assert(staleFetch === 0 && staleShots === 1, "the refetch happens once")
    const staleSidecar = JSON.parse(
      await readFile(join(staleShotDir, `${NODE}.json`), "utf8"),
    ) as { scale: number; updatedAt?: number }
    assert(staleSidecar.scale === 2, "the replacement records the scale it was asked for")
    assert(staleSidecar.updatedAt === staleStamp, "and keeps the file stamp it was fetched against")
    const staleSettled = await run(["watch", FILE, NODE], stale)
    assert(staleSettled === 0 && staleShots === 1, "the same shot is not fetched a second time")
    assert(
      (await readFile(join(staleDir, "refresh.log"), "utf8")).trim().endsWith(`check ${FILE} ${NODE} unchanged`),
      "once replaced the shot reads as current",
    )
    process.env.PAPER_PEEK_LOG = watchLog

    const closedWatch = scriptedPaper({
      cacheDir: watchDir,
      listResources: () => listPayload(false, undefined, stamp + 5),
      screenshot: () => {
        watchShots += 1
        return shotPayload(jpeg, null)
      },
    })
    const closedWord = await run(["watch", FILE, NODE], closedWatch)
    assert(closedWord === 0 && watchShots === 1, "a closed file does not fetch")
    assert(
      (await readFile(watchLog, "utf8")).trim().endsWith(`check ${FILE} ${NODE} unchanged`),
      "a closed file is an unchanged check",
    )
    const downWatch = scriptedPaper({
      cacheDir: watchDir,
      listResources: () => {
        throw new Error("connection refused")
      },
      screenshot: () => {
        watchShots += 1
        return shotPayload(jpeg, null)
      },
    })
    const downWord = await run(["watch", FILE, NODE], downWatch)
    assert(downWord === 0 && watchShots === 1, "Paper down does not fetch")
    assert(
      (await readFile(watchLog, "utf8")).trim().endsWith(`check ${FILE} ${NODE} down`),
      "Paper down is logged as down",
    )
    const blindDir = await scratchDir("paper-fetch-watch-blind-")
    process.env.PAPER_PEEK_LOG = join(blindDir, "refresh.log")
    const blind = scriptedPaper({
      cacheDir: blindDir,
      listResources: () => listPayload(true),
      screenshot: () => {
        watchShots += 1
        return shotPayload(jpeg, null)
      },
    })
    const blindWord = await run(["watch", FILE, NODE], blind)
    assert(blindWord === 0 && watchShots === 1, "a file with no stamp does not fetch")
    assert(
      (await readFile(join(blindDir, "refresh.log"), "utf8")) === `check ${FILE} ${NODE} unchanged\n`,
      "a missing stamp is an unchanged check",
    )
    await rm(watchDir, { recursive: true, force: true })
    await rm(blindDir, { recursive: true, force: true })
    await deadlineTests(script, jpeg)
    await cappedReplyTests(script)
    await boundShotTests(script, jpeg)
    await boundNameTests()
    await memoryTests()
  } finally {
    if (previousLog === undefined) delete process.env.PAPER_PEEK_LOG
    else process.env.PAPER_PEEK_LOG = previousLog
    if (previousSettings === undefined) delete process.env.PAPER_PEEK_SETTINGS
    else process.env.PAPER_PEEK_SETTINGS = previousSettings
    await clearScratch()
  }

  console.log("paper-fetch.test.ts: ok")
}

const FILE_B = "01M3FYEHC2WZ9YC2DC3AJMX995"
const NODE_B = "1-0"
const PAGE = "p-1-0"
const FOLDER_A = "01M3FSZV4GNV5WV4WPRBS76WRB"
const FOLDER_B = "01M3STUDIOFOLDER0000000001"

function storedProjects(): string {
  return JSON.stringify({
    truncated: false,
    resources: [
      { kind: "folder", id: FOLDER_A, name: "Client" },
      { kind: "folder", id: FOLDER_B, name: "Studio" },
      { kind: "open-file", id: FILE, name: "Audiol", folder: FOLDER_A, active: false },
      { kind: "closed-file", id: FILE_B, name: "Site", folder: FOLDER_B },
    ],
  })
}

function pageFile(fileId: string, pageName: string): string {
  return JSON.stringify({ fileId, pages: [{ id: PAGE, name: pageName, order: 0 }] })
}

function artboardFile(fileId: string, nodeId: string, name: string): string {
  return JSON.stringify({
    fileId,
    pageId: PAGE,
    artboards: [{ id: nodeId, name, width: 8 }],
  })
}

function wireFiles(openA: boolean, openB: boolean, includeB: boolean, truncated: boolean): unknown {
  const resources: Record<string, unknown>[] = [
    { id: FOLDER_A, name: "Client", type: "folder" },
    { id: FOLDER_B, name: "Studio", type: "folder" },
  ]
  const fileA: Record<string, unknown> = { id: FILE, name: "Audiol", type: "file", parentId: FOLDER_A }
  if (openA) {
    fileA.open = true
    fileA.active = false
  }
  resources.push(fileA)
  if (includeB) {
    const fileB: Record<string, unknown> = { id: FILE_B, name: "Site", type: "file", parentId: FOLDER_B }
    if (openB) {
      fileB.open = true
      fileB.active = false
    }
    resources.push(fileB)
  }
  return {
    content: [{ type: "text", text: JSON.stringify({ truncated, resources }) }],
  }
}

async function capture(
  argv: readonly string[],
  source: Parameters<typeof run>[1],
): Promise<{ readonly code: 0 | 2 | 3; readonly stdout: string }> {
  const chunks: string[] = []
  const write = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
    return true
  }) as typeof process.stdout.write
  try {
    const code = await run(argv, source)
    return { code, stdout: chunks.join("") }
  } finally {
    process.stdout.write = write
  }
}

type SavedMemory = {
  fileId: string
  pageId: string
  nodeId: string
  projectName: string
  artboardName: string
  byFile: Record<string, { nodeId: string; artboardName: string }>
  recent: { fileId: string; nodeId: string; artboardName: string; projectName: string }[]
}

async function memoryTests(): Promise<void> {
  const stateDir = await scratchDir("paper-peek-state-")
  const cacheDir = await scratchDir("paper-peek-cache-")
  const statePath = join(stateDir, "current.json")
  const previousState = process.env.PAPER_PEEK_STATE
  const previousCache = process.env.PAPER_PEEK_CACHE
  process.env.PAPER_PEEK_STATE = statePath
  process.env.PAPER_PEEK_CACHE = cacheDir
  let listCalls = 0
  let infoCalls = 0
  let openA = true
  let openB = true
  let includeB = true
  let truncated = false
  let hideNode = ""
  const source = scriptedPaper({
    cacheDir,
    listResources: () => {
      listCalls += 1
      return wireFiles(openA, openB, includeB, truncated)
    },
    basicInfo: (asked) => {
      infoCalls += 1
      const nodeId = asked.fileId === FILE ? NODE : NODE_B
      const name = asked.fileId === FILE ? "Tokens" : "Home"
      const artboards = hideNode === nodeId ? [] : [{ id: nodeId, name, width: 8 }]
      return basicPayload({ pageId: asked.pageId, artboards })
    },
  })
  try {
    await mkdir(join(cacheDir, "pages"), { recursive: true })
    await mkdir(join(cacheDir, "artboards", FILE), { recursive: true })
    await mkdir(join(cacheDir, "artboards", FILE_B), { recursive: true })
    await writeFile(join(cacheDir, "projects.json"), storedProjects())
    await writeFile(join(cacheDir, "pages", `${FILE}.json`), pageFile(FILE, "Page 1"))
    await writeFile(join(cacheDir, "pages", `${FILE_B}.json`), pageFile(FILE_B, "Cover"))
    await writeFile(join(cacheDir, "artboards", FILE, `${PAGE}.json`), artboardFile(FILE, NODE, "Tokens"))
    await writeFile(
      join(cacheDir, "artboards", FILE_B, `${PAGE}.json`),
      artboardFile(FILE_B, NODE_B, "Home"),
    )

    assert((await run(["remember", FILE, PAGE, NODE], source)) === 0, "remember writes the first artboard")
    assert((await run(["remember", FILE_B, PAGE, NODE_B], source)) === 0, "remember writes the second project")
    const saved = JSON.parse(await readFile(statePath, "utf8")) as SavedMemory
    assert(saved.fileId === FILE_B && saved.artboardName === "Home", "the newest artboard is current")
    assert(saved.projectName === "Site", "the current project name comes from the cache")
    assert(saved.byFile[FILE]?.artboardName === "Tokens", "the first project keeps its artboard")
    assert(saved.byFile[FILE_B]?.nodeId === NODE_B, "the second project keeps its artboard")
    assert(
      saved.recent.map((item) => `${item.projectName}:${item.artboardName}`).join(",") === "Site:Home,Audiol:Tokens",
      "recent artboards are newest first",
    )

    assert((await run(["remember", FILE, PAGE, NODE], source)) === 0, "remembering the first artboard again is accepted")
    const returned = JSON.parse(await readFile(statePath, "utf8")) as SavedMemory
    assert(returned.fileId === FILE && returned.artboardName === "Tokens", "returning to the first project restores its artboard")
    assert(returned.recent.length === 2, "a repeated artboard does not grow the recent list")
    assert(
      returned.recent[0]?.fileId === FILE && returned.recent[1]?.fileId === FILE_B,
      "the repeated artboard moves to the front",
    )
    const stable = await readFile(statePath, "utf8")
    assert((await run(["remember", FILE, PAGE, NODE], source)) === 0, "remembering the current artboard again is accepted")
    assert((await readFile(statePath, "utf8")) === stable, "remembering the current artboard again writes the same file")

    listCalls = 0
    infoCalls = 0
    const listed = await capture(["browser", "projects"], source)
    assert(listed.code === 0 && listCalls === 0 && infoCalls === 0, "a cached project list does not call Paper")
    const rows = JSON.parse(listed.stdout) as { rows: { kind: string; label: string; fileId?: string }[] }
    assert(rows.rows[0]?.kind === "header" && rows.rows[0]?.label === "Recent", "recent artboards sit at the top")
    assert(rows.rows[1]?.kind === "recent" && rows.rows[1]?.label === "Tokens", "the newest recent row is the current artboard")
    assert(rows.rows.some((row) => row.kind === "header" && row.label === "Client"), "projects are grouped by folder")
    assert(rows.rows.some((row) => row.kind === "project" && row.label === "Audiol"), "a file is a project row")
    assert(!rows.rows.some((row) => row.label === "Client" && row.kind === "project"), "a folder is not a project")
    const projectLabels = rows.rows.filter((row) => row.kind === "header" && row.label !== "Recent" && row.label !== "Projects").map((row) => row.label)
    assert(projectLabels.join(",") === "Client,Studio", "folder groups are alphabetical")

    const resolved = await capture(["resolve"], source)
    assert(resolved.code === 0 && resolved.stdout === '{"kind":"shot"}\n', "an artboard that is still in Paper opens")
    assert(infoCalls === 1, "an open file is checked with the page catalog")
    const back = await capture(["resolve-project", FILE_B], source)
    assert(back.code === 0 && back.stdout === '{"kind":"shot"}\n', "switching back opens that project's artboard")
    const restored = JSON.parse(await readFile(statePath, "utf8")) as SavedMemory
    assert(restored.fileId === FILE_B && restored.artboardName === "Home", "switching back makes that artboard current")
    assert(restored.recent[0]?.fileId === FILE_B, "switching back moves that artboard to the front of recent")

    openA = false
    infoCalls = 0
    await writeFile(statePath, stable)
    const closed = await capture(["resolve"], source)
    assert(closed.code === 0 && closed.stdout === '{"kind":"shot"}\n', "a closed file keeps the cached artboard")
    assert(infoCalls === 0, "a closed file is not opened to check the artboard")
    openA = true

    hideNode = NODE
    const gone = await capture(["resolve"], source)
    assert(gone.code === 0, "a deleted artboard does not fail the command")
    assert(
      gone.stdout === '{"kind":"projects","notice":"That artboard is gone."}\n',
      "a deleted artboard opens the browser with a short message",
    )
    const forgotten = JSON.parse(await readFile(statePath, "utf8")) as SavedMemory
    assert(forgotten.fileId === "" && forgotten.byFile[FILE] === undefined, "a deleted artboard is dropped")
    assert(forgotten.byFile[FILE_B]?.artboardName === "Home", "another project's artboard stays")
    hideNode = ""

    await writeFile(statePath, stable)
    includeB = false
    truncated = false
    const missingFile = await capture(["resolve-project", FILE_B], source)
    assert(
      missingFile.stdout === '{"kind":"projects","notice":"That artboard is gone."}\n',
      "a deleted project opens the browser",
    )
    assert((await run(["remember", FILE_B, PAGE, NODE_B], source)) === 0, "remember the second artboard before the truncated list")
    includeB = false
    truncated = true
    const unsure = await capture(["resolve"], source)
    assert(unsure.stdout === '{"kind":"shot"}\n', "a truncated project list does not drop the artboard")
    truncated = false
    includeB = true

    listCalls = 0
    const down = scriptedPaper({
      cacheDir,
      listResources: () => {
        throw new Error("connection refused")
      },
      basicInfo: () => {
        throw new Error("connection refused")
      },
    })
    await writeFile(statePath, stable)
    const offline = await capture(["resolve"], down)
    assert(offline.stdout === '{"kind":"shot"}\n', "Paper down still opens the cached artboard")
    assert((await readFile(statePath, "utf8")) === stable, "Paper down leaves the remembered artboard in place")

    const fresh = await capture(["resolve-project", "01M3OTHERFILE00000000000001"], source)
    assert(
      fresh.stdout === '{"kind":"pages","fileId":"01M3OTHERFILE00000000000001","notice":""}\n',
      "a project with no memory opens its pages",
    )
    listCalls = 0
    infoCalls = 0
    const pages = await capture(["browser", "pages", FILE], source)
    assert(pages.code === 0 && listCalls === 0 && infoCalls === 0, "a remembered project's cached pages do not call Paper")
    const pageRows = JSON.parse(pages.stdout) as { rows: { kind: string; label: string }[] }
    assert(pageRows.rows[0]?.kind === "page" && pageRows.rows[0]?.label === "Page 1", "cached pages keep Paper's names")
    await writeFile(
      join(cacheDir, "artboards", FILE, `${PAGE}.json`),
      JSON.stringify({
        fileId: FILE,
        pageId: PAGE,
        artboards: [
          { id: NODE, name: "Tokens", width: 8 },
          { id: "QPO-0", name: "Library", width: 12 },
        ],
      }),
    )
    const boards = await capture(["browser", "artboards", FILE, PAGE], source)
    assert(boards.code === 0 && listCalls === 0 && infoCalls === 0, "cached artboards do not call Paper")
    const boardRows = JSON.parse(boards.stdout) as { rows: { kind: string; label: string }[] }
    assert(
      boardRows.rows.map((row) => row.label).join(",") === "Tokens,Library",
      "cached artboards keep Paper's order and names",
    )

    await rm(statePath, { force: true })
    const empty = await capture(["resolve"], down)
    assert(empty.stdout === '{"kind":"projects","notice":""}\n', "no remembered artboard opens the browser")

    const legacy = JSON.stringify({ fileId: FILE, pageId: PAGE, nodeId: NODE })
    await writeFile(statePath, legacy)
    openA = true
    hideNode = ""
    const migrated = await capture(["browser", "projects"], source)
    const legacyRows = JSON.parse(migrated.stdout) as { rows: { kind: string; label: string }[] }
    assert(
      legacyRows.rows.some((row) => row.kind === "recent" && row.label === NODE),
      "an older state file still contributes one recent artboard",
    )
    assert((await readFile(statePath, "utf8")) === legacy, "reading recent artboards does not rewrite the state file")

    await rm(statePath, { force: true })
    for (let i = 1; i <= 6; i++) {
      const nodeId = `n-${i}`
      assert((await run(["remember", FILE, PAGE, nodeId], source)) === 0, "remember accepts six artboards")
    }
    const capped = JSON.parse(await readFile(statePath, "utf8")) as SavedMemory
    assert(capped.recent.length === 5, "recent keeps five artboards")
    assert(capped.recent[0]?.nodeId === "n-6", "the newest of six stays first")
    assert(!capped.recent.some((item) => item.nodeId === "n-1"), "the oldest artboard drops off the recent list")
    assert((await run(["remember", "../x", PAGE, NODE], source)) === 3, "a path id is rejected")
    const folded = projectRows(
      [{ id: FILE, name: "Site", folderId: FOLDER_A, folderName: "Projects" }],
      { current: null, byFile: {}, recent: [] },
    )
    assert(
      folded.filter((row) => row.kind === "header").map((row) => row.label).join(",") === "Projects",
      "a folder named Projects is listed once",
    )
  } finally {
    if (previousState === undefined) delete process.env.PAPER_PEEK_STATE
    else process.env.PAPER_PEEK_STATE = previousState
    if (previousCache === undefined) delete process.env.PAPER_PEEK_CACHE
    else process.env.PAPER_PEEK_CACHE = previousCache
    await rm(stateDir, { recursive: true, force: true })
    await rm(cacheDir, { recursive: true, force: true })
  }
}

type LocalPaper = {
  readonly url: string
  close(): Promise<void>
}

function sseReply(id: number, result: unknown): string {
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`
}

async function readRequest(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString("utf8")
}

function listen(server: ReturnType<typeof createServer>): Promise<LocalPaper> {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (address === null || typeof address === "string") {
        reject(new Error("test server has no port"))
        return
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/mcp`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections()
            server.close(() => done())
          }),
      })
    })
  })
}

// Accepts the POST and then never finishes the body. Headers go out, a
// partial SSE line follows, and res.end is never called.
async function hangingBody(): Promise<LocalPaper> {
  const server = createServer((req, res) => {
    req.resume()
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    res.write("event: message\ndata: ")
  })
  return listen(server)
}

// Accepts the POST and then sends nothing, so the deadline covers the post
// itself and not only a body that has already started.
async function hangingPost(): Promise<LocalPaper> {
  const server = createServer((req) => {
    req.resume()
  })
  return listen(server)
}

async function answeringPaper(jpeg: Uint8Array): Promise<LocalPaper> {
  const server = createServer((req, res) => {
    void answerPaper(req, res, jpeg)
  })
  return listen(server)
}

async function answerPaper(req: IncomingMessage, res: ServerResponse, jpeg: Uint8Array): Promise<void> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readRequest(req)) as unknown
  } catch {
    res.writeHead(400)
    res.end()
    return
  }
  const id = typeof parsed === "object" && parsed !== null && "id" in parsed ? Number(parsed.id) : 1
  const method =
    typeof parsed === "object" && parsed !== null && "method" in parsed ? String(parsed.method) : ""
  const params =
    typeof parsed === "object" && parsed !== null && "params" in parsed ? parsed.params : undefined
  const tool =
    typeof params === "object" && params !== null && "name" in params ? String(params.name) : ""
  let result: unknown = {
    protocolVersion: "2025-06-18",
    capabilities: {},
    serverInfo: { name: "paper-peek-test", version: "0" },
  }
  if (method === "tools/call" && tool === "list_resources") result = listPayload(true)
  if (method === "tools/call" && tool === "get_screenshot") result = shotPayload(jpeg, null)
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Mcp-Session-Id": "paper-peek-test",
  })
  res.end(sseReply(id, result))
}

function runShot(
  script: string,
  cache: string,
  url: string,
): Promise<{ readonly status: number | null; readonly stdout: string; readonly stderr: string; readonly elapsed: number }> {
  // spawnSync would block this process, and the local Paper stands in this
  // process, so the helper's connection would sit unaccepted until the
  // deadline. The child has to run while this server's event loop turns.
  const started = Date.now()
  const child: ChildProcess = spawn(script, ["shot", FILE, NODE], {
    env: {
      ...process.env,
      PAPER_MCP_URL: url,
      PAPER_PEEK_CACHE: cache,
      PAPER_PEEK_LOG: join(cache, "refresh.log"),
      PAPER_PEEK_SETTINGS: join(cache, "missing-settings.json"),
    },
  })
  let stdout = ""
  let stderr = ""
  child.stdout?.setEncoding("utf8")
  child.stderr?.setEncoding("utf8")
  child.stdout?.on("data", (chunk: string) => {
    stdout += chunk
  })
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk
  })
  const timer = setTimeout(() => {
    child.kill()
  }, PAPER_REQUEST_DEADLINE_MS + 5000)
  return new Promise((resolve) => {
    child.on("close", (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, stderr, elapsed: Date.now() - started })
    })
  })
}

function assertInsideDeadline(elapsed: number, label: string): void {
  assert(
    elapsed >= PAPER_REQUEST_DEADLINE_MS - 250 && elapsed < PAPER_REQUEST_DEADLINE_MS + 5000,
    `${label} fails inside the deadline (elapsed ${elapsed} ms, deadline ${PAPER_REQUEST_DEADLINE_MS} ms)`,
  )
}

async function deadlineTests(script: string, jpeg: Uint8Array): Promise<void> {
  const freshCache = await scratchDir("paper-fetch-deadline-fresh-")
  const paper = await answeringPaper(jpeg)
  try {
    const fresh = await runShot(script, freshCache, paper.url)
    assert(fresh.status === 0, "a small reply exits 0")
    const parsed = JSON.parse(fresh.stdout) as {
      kind: string
      image?: { width: number; height: number; imagePath: string }
    }
    assert(parsed.kind === "fresh", "a small well-formed reply returns a fresh shot")
    assert(parsed.image?.width === 8 && parsed.image?.height === 6, "the fresh shot keeps the JPEG size")
    const stored = await readFile(parsed.image!.imagePath)
    assert(stored[0] === 0xff && stored[1] === 0xd8, "the fresh shot is the JPEG the server sent")
    assert(fresh.elapsed < PAPER_REQUEST_DEADLINE_MS, "a small reply returns before the deadline")
  } finally {
    await paper.close()
  }

  const hungCache = await scratchDir("paper-fetch-deadline-hung-")
  const body = await hangingBody()
  try {
    const hung = await runShot(script, hungCache, body.url)
    assert(hung.status === 2 && hung.stderr === "paper-down\n", "a body that never ends is paper-down")
    const parsed = JSON.parse(hung.stdout) as { kind: string; reason?: string }
    assert(parsed.kind === "unavailable" && parsed.reason === "paper-down", "a hung body reports paper-down")
    assertInsideDeadline(hung.elapsed, "a body that never ends")
  } finally {
    await body.close()
  }

  const post = await hangingPost()
  try {
    const hung = await runShot(script, hungCache, post.url)
    assert(hung.status === 2 && hung.stderr === "paper-down\n", "a post that never answers is paper-down")
    assertInsideDeadline(hung.elapsed, "a post that never answers")
  } finally {
    await post.close()
  }

  const seededCache = await scratchDir("paper-fetch-deadline-cached-")
  const seed = await answeringPaper(jpeg)
  let imagePath = ""
  try {
    const seeded = await runShot(script, seededCache, seed.url)
    assert(seeded.status === 0, "seed a JPEG before the body hangs")
    const parsed = JSON.parse(seeded.stdout) as { kind: string; image?: { imagePath: string } }
    assert(parsed.kind === "fresh" && parsed.image !== undefined, "the seed is a fresh shot")
    imagePath = parsed.image.imagePath
  } finally {
    await seed.close()
  }
  const before = await readFile(imagePath)
  const again = await hangingBody()
  try {
    const kept = await runShot(script, seededCache, again.url)
    assert(kept.status === 0, "a cached shot still exits 0 when the body hangs")
    const parsed = JSON.parse(kept.stdout) as {
      kind: string
      reason?: string
      image?: { imagePath: string }
    }
    assert(
      parsed.kind === "cached" && parsed.reason === "paper-down" && parsed.image?.imagePath === imagePath,
      "a hung body keeps the stored JPEG and says paper-down",
    )
    const after = await readFile(imagePath)
    assert(Buffer.from(before).equals(Buffer.from(after)), "a hung body leaves the JPEG bytes in place")
    assertInsideDeadline(kept.elapsed, "a cached shot with a hung body")
  } finally {
    await again.close()
  }
}

const TWO_X_JPEG_BYTES = 285485
const TWO_X_REPLY_BYTES = 380853

function twoXJpeg(): Uint8Array {
  const padded = new Uint8Array(TWO_X_JPEG_BYTES)
  padded.set(makeMinimalJpeg(2000, 1250))
  return padded
}

function shotEnvelope(jpeg: Uint8Array, id: number): string {
  const result = {
    content: [
      { type: "image", mimeType: "image/jpeg", data: Buffer.from(jpeg).toString("base64") },
      { type: "text", text: "Note: Image was resized to 2000x1250px to fit size limits." },
    ],
  }
  return `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`
}

type ShotReply =
  | { readonly kind: "body"; readonly status: number; readonly body: Buffer }
  | { readonly kind: "flood" }

async function shotServer(reply: ShotReply): Promise<{
  readonly url: string
  readonly written: () => number
  readonly overflow: () => boolean
  readonly close: () => Promise<void>
}> {
  let written = 0
  let overflow = false
  let stopped = false
  const server = createServer((req, res) => {
    void (async () => {
      let parsed: unknown
      try {
        parsed = JSON.parse(await readRequest(req)) as unknown
      } catch {
        res.destroy()
        return
      }
      const method =
        typeof parsed === "object" && parsed !== null && "method" in parsed ? String(parsed.method) : ""
      const params =
        typeof parsed === "object" && parsed !== null && "params" in parsed ? parsed.params : undefined
      const tool =
        typeof params === "object" && params !== null && "name" in params ? String(params.name) : ""
      const id = typeof parsed === "object" && parsed !== null && "id" in parsed ? Number(parsed.id) : 1
      if (method === "tools/call" && tool === "get_screenshot") {
        if (reply.kind === "flood") {
          flood(res)
          return
        }
        written += reply.body.length
        res.writeHead(reply.status, {
          "Content-Type": "text/event-stream",
          "Content-Length": reply.body.length,
          "Mcp-Session-Id": "paper-peek-test",
        })
        res.end(reply.body)
        return
      }
      const result =
        method === "tools/call" && tool === "list_resources"
          ? listPayload(true)
          : { protocolVersion: "2025-06-18", capabilities: {} }
      const body = Buffer.from(sseReply(id, result), "utf8")
      written += body.length
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Content-Length": body.length,
        "Mcp-Session-Id": "paper-peek-test",
      })
      res.end(body)
    })()
  })

  function flood(res: ServerResponse): void {
    res.writeHead(500, { "Content-Type": "text/plain", Connection: "close" })
    res.on("error", () => {
      stopped = true
    })
    res.on("close", () => {
      stopped = true
    })
    const chunk = Buffer.alloc(4096, 0x78)
    const safety = REPLY_BYTE_CAP + 32 * 1024 * 1024
    const pump = (): void => {
      if (stopped) return
      let ok = true
      while (ok && !stopped && written < safety) {
        try {
          ok = res.write(chunk)
        } catch {
          stopped = true
          return
        }
        written += chunk.length
      }
      if (written >= safety) {
        overflow = true
        stopped = true
        return
      }
      if (!stopped) res.once("drain", pump)
    }
    pump()
  }

  const paper = await listen(server)
  return {
    url: paper.url,
    written: () => written,
    overflow: () => overflow,
    close: () => paper.close(),
  }
}

async function jpegMissing(cacheDir: string): Promise<boolean> {
  try {
    await readFile(join(cacheDir, "shots", FILE, `${NODE}.jpg`))
    return false
  } catch {
    return true
  }
}

async function cappedReplyTests(script: string): Promise<void> {
  const twoXBody = shotEnvelope(twoXJpeg(), 3)
  assert(
    Buffer.byteLength(twoXBody) === TWO_X_REPLY_BYTES,
    "the wrapped 2x shot stays the size the decision records",
  )
  assert(TWO_X_REPLY_BYTES < REPLY_BYTE_CAP, "a real 2x shot sits under the cap")
  assert(TWO_X_REPLY_BYTES > 261602, "the wrapped 2x shot is larger than the largest saved 1x reply")

  const valid = Buffer.from(shotEnvelope(makeMinimalJpeg(8, 6), 3), "utf8")
  const over = Buffer.alloc(REPLY_BYTE_CAP + 1, 0x20)
  over.set(valid)
  const overDir = await scratchDir("paper-fetch-over-cap-")
  const overPaper = await shotServer({ kind: "body", status: 200, body: over })
  try {
    const result = await runShot(script, overDir, overPaper.url)
    assert(result.status === 2 && result.stderr === "paper-down\n", "a body one byte over the cap fails")
    const parsed = JSON.parse(result.stdout) as { kind: string }
    assert(parsed.kind === "unavailable", "a body one byte over the cap does not return a shot")
    assert(await jpegMissing(overDir), "a body one byte over the cap writes no JPEG")
  } finally {
    await overPaper.close()
  }

  const twoXDir = await scratchDir("paper-fetch-twox-")
  const twoXPaper = await shotServer({ kind: "body", status: 200, body: Buffer.from(twoXBody, "utf8") })
  try {
    const result = await runShot(script, twoXDir, twoXPaper.url)
    assert(result.status === 0, "a real 2x shot under the cap succeeds")
    const parsed = JSON.parse(result.stdout) as {
      kind: string
      image: { width: number; height: number; byteLength: number }
    }
    assert(parsed.kind === "fresh", "a body the size of a real 2x shot returns a fresh shot")
    assert(parsed.image.width === 2000 && parsed.image.height === 1250, "the fresh shot keeps the measured frame")
    assert(parsed.image.byteLength === TWO_X_JPEG_BYTES, "the fresh shot keeps the measured byte size")
  } finally {
    await twoXPaper.close()
  }

  const smallDir = await scratchDir("paper-fetch-small-down-")
  const smallPaper = await shotServer({ kind: "body", status: 500, body: Buffer.from("nope") })
  try {
    const result = await runShot(script, smallDir, smallPaper.url)
    assert(result.status === 2 && result.stderr === "paper-down\n", "a non-200 whose body is under the cap is paper-down")
    assert(await jpegMissing(smallDir), "a small non-200 writes no JPEG")
  } finally {
    await smallPaper.close()
  }

  const floodDir = await scratchDir("paper-fetch-flood-")
  const floodPaper = await shotServer({ kind: "flood" })
  try {
    const started = Date.now()
    const result = await runShot(script, floodDir, floodPaper.url)
    const elapsed = Date.now() - started
    assert(result.status === 2 && result.stderr === "paper-down\n", "a non-200 whose body is over the cap fails")
    assert(elapsed < 5000, "an open error body stops at the cap rather than the deadline")
    assert(floodPaper.written() > REPLY_BYTE_CAP, "the open error body is read past the cap")
    // The socket can already be holding the next chunks when the cap trips.
    assert(
      floodPaper.written() < REPLY_BYTE_CAP + 12 * 1024 * 1024,
      "a non-200 whose body is over the cap stops at the cap",
    )
    assert(!floodPaper.overflow(), "the open error body is not read up to the safety limit")
    assert(await jpegMissing(floodDir), "an open error body writes no JPEG")
  } finally {
    await floodPaper.close()
  }
}

function paddedImageData(jpeg: Uint8Array, length: number): string {
  const encoded = Buffer.from(jpeg).toString("base64")
  assert(encoded.length <= length, "the JPEG base64 fits in the padded image string")
  return encoded + "*".repeat(length - encoded.length)
}

async function sidecarMissing(cacheDir: string): Promise<boolean> {
  try {
    await readFile(join(cacheDir, "shots", FILE, `${NODE}.json`))
    return false
  } catch {
    return true
  }
}

async function frameShot(prefix: string, width: number, height: number) {
  const cacheDir = await scratchDir(prefix)
  const source = scriptedPaper({
    cacheDir,
    listResources: () => listPayload(true),
    screenshot: () => shotPayload(makeMinimalJpeg(width, height), null),
  })
  return { cacheDir, source, shot: await fetchArtboard(source, ids()) }
}

async function boundFrameTests(): Promise<void> {
  assert(2000 <= SHOT_EDGE_MAX, "Paper's 2000 pixel long edge sits inside the edge bound")
  assert(2000 * 2000 <= SHOT_PIXELS_MAX, "the most pixels Paper sends sit inside the pixel bound")
  assert(makeMinimalJpeg(65535, 65535).byteLength <= IMAGE_BYTES_MAX, "a 65535 square frame fits the byte bound")

  const bomb = await frameShot("paper-fetch-frame-bomb-", 65535, 65535)
  assert(
    bomb.shot.kind === "unavailable" && bomb.shot.reason === "bad-image",
    "a 65535 square frame is bad-image",
  )
  assert(await jpegMissing(bomb.cacheDir), "a 65535 square frame writes no JPEG")
  assert(await sidecarMissing(bomb.cacheDir), "a 65535 square frame writes no sidecar")

  const wide = await frameShot("paper-fetch-frame-wide-", SHOT_EDGE_MAX + 1, 1)
  assert(wide.shot.kind === "unavailable" && wide.shot.reason === "bad-image", "a frame one pixel too wide is bad-image")
  assert(await jpegMissing(wide.cacheDir), "a frame one pixel too wide writes no JPEG")

  const tall = await frameShot("paper-fetch-frame-tall-", 1, SHOT_EDGE_MAX + 1)
  assert(tall.shot.kind === "unavailable" && tall.shot.reason === "bad-image", "a frame one pixel too tall is bad-image")
  assert(await jpegMissing(tall.cacheDir), "a frame one pixel too tall writes no JPEG")

  const edgeW = SHOT_EDGE_MAX
  const edgeH = SHOT_PIXELS_MAX / SHOT_EDGE_MAX
  assert(Number.isInteger(edgeH) && edgeH < SHOT_EDGE_MAX, "both edges can fit while the pixels do not")
  const dense = await frameShot("paper-fetch-frame-dense-", edgeW, edgeH + 1)
  assert(
    dense.shot.kind === "unavailable" && dense.shot.reason === "bad-image",
    "a frame inside both edges and over the pixel bound is bad-image",
  )
  assert(await jpegMissing(dense.cacheDir), "a frame over the pixel bound writes no JPEG")

  const at = await frameShot("paper-fetch-frame-at-", edgeW, edgeH)
  assert(
    at.shot.kind === "fresh" && at.shot.image.width === edgeW && at.shot.image.height === edgeH,
    "a frame at both bounds still stores",
  )

  const capped = await frameShot("paper-fetch-frame-capped-", 2000, 1763)
  assert(capped.shot.kind === "fresh", "the 2000 by 1763 shot Paper sends still stores")

  // A file that reached the cache some other way, before the bound existed.
  const planted = await frameShot("paper-fetch-frame-planted-", 8, 6)
  assert(planted.shot.kind === "fresh", "a small shot stores before it is replaced on disk")
  await writeFile(planted.shot.image.imagePath, makeMinimalJpeg(65535, 65535))
  const reread = await readArtboard(planted.source, ids())
  assert(reread.kind === "unavailable", "an oversized frame already in the cache is not offered")
}

function boards(count: number, width: number | null): unknown[] {
  const list: unknown[] = []
  for (let i = 0; i < count; i++) list.push({ id: `A${i}-0`, name: `Board ${i}`, width, height: null })
  return list
}

async function boundCountTests(jpeg: Uint8Array): Promise<void> {
  const target = ids()
  const pageId = parsePageId("p-3-0")
  assert(pageId !== null, "page id parses")

  // Every artboard arrives without a width. Only the first few are measured.
  let shots = 0
  const unmeasured = MEASURE_MAX + 5
  const measuring = scriptedPaper({
    cacheDir: await scratchDir("paper-fetch-count-measure-"),
    listResources: () => listPayload(true),
    basicInfo: (asked) => basicPayload({ pageId: asked.pageId, artboards: boards(unmeasured, null) }),
    screenshot: () => {
      shots += 1
      return shotPayload(jpeg, null)
    },
  })
  const listed = await listArtboards(measuring, target.fileId, pageId, false)
  assert(listed.kind === "fresh" && listed.catalog.artboards.length === unmeasured, "every artboard is still listed")
  assert(shots === MEASURE_MAX, "measuring stops at the bound")
  assert(
    listed.catalog.artboards[MEASURE_MAX - 1]?.width === 8 && listed.catalog.artboards[MEASURE_MAX]?.width === null,
    "artboards past the bound keep a null width",
  )
  const again = await listArtboards(measuring, target.fileId, pageId, false)
  assert(again.kind === "cached" && shots === MEASURE_MAX, "the capped catalog is served from the cache")

  const atList = scriptedPaper({
    cacheDir: await scratchDir("paper-fetch-count-at-"),
    listResources: () => listPayload(true),
    basicInfo: (asked) => basicPayload({ pageId: asked.pageId, artboards: boards(LIST_MAX, 100) }),
  })
  const atListed = await listArtboards(atList, target.fileId, pageId, false)
  assert(atListed.kind === "fresh" && atListed.catalog.artboards.length === LIST_MAX, "a list at the bound stores")

  const overDir = await scratchDir("paper-fetch-count-over-")
  const overList = scriptedPaper({
    cacheDir: overDir,
    listResources: () => listPayload(true),
    basicInfo: (asked) =>
      asked.pageId === undefined
        ? basicPayload({ pages: boards(LIST_MAX + 1, null).map((item) => ({ ...(item as object), type: "page" })) })
        : basicPayload({ pageId: asked.pageId, artboards: boards(LIST_MAX + 1, 100) }),
  })
  const overListed = await listArtboards(overList, target.fileId, pageId, false)
  assert(
    overListed.kind === "unavailable" && overListed.reason === "bad-payload",
    "an artboard list one over the bound is bad-payload",
  )
  const overPages = await listPages(overList, target.fileId, false)
  assert(
    overPages.kind === "unavailable" && overPages.reason === "bad-payload",
    "a page list one over the bound is bad-payload",
  )
  assert(!(await readdir(overDir)).includes("artboards"), "a list over the bound writes no catalog")

  const resources: unknown[] = []
  for (let i = 0; i <= LIST_MAX; i++) resources.push({ id: `F${i}`, name: `File ${i}`, type: "file" })
  const overProjects = await listProjects(
    scriptedPaper({
      cacheDir: await scratchDir("paper-fetch-count-projects-"),
      listResources: () => ({ content: [{ type: "text", text: JSON.stringify({ resources, truncated: false }) }] }),
    }),
  )
  assert(
    overProjects.kind === "unavailable" && overProjects.reason === "bad-payload",
    "a project list one over the bound is bad-payload",
  )

  // The log keeps its newest half once it passes the bound.
  const logDir = await scratchDir("paper-fetch-count-log-")
  const logPath = join(logDir, "refresh.log")
  const previousLog = process.env.PAPER_PEEK_LOG
  process.env.PAPER_PEEK_LOG = logPath
  try {
    const old = `check ${FILE} ${NODE} unchanged\n`
    await writeFile(logPath, old.repeat(Math.ceil(LOG_BYTES_MAX / old.length) + 1))
    const code = await run(
      ["watch", FILE, NODE],
      scriptedPaper({ cacheDir: logDir, listResources: () => listPayload(true) }),
    )
    assert(code === 0, "watch still exits 0 when the log is trimmed")
    const text = await readFile(logPath, "utf8")
    assert(text.length <= LOG_BYTES_MAX / 2, "a log past the bound is cut to its newer half")
    assert(text.length > LOG_BYTES_MAX / 4, "the newer half is kept, not dropped")
    assert(text.startsWith("check "), "the trimmed log starts on a whole line")
    assert(/\ncheck \S+ \S+ \w+\n$/.test(text), "the newest line is the last one")
  } finally {
    if (previousLog === undefined) delete process.env.PAPER_PEEK_LOG
    else process.env.PAPER_PEEK_LOG = previousLog
  }
}

async function boundShotTests(script: string, jpeg: Uint8Array): Promise<void> {
  assert(NOTE.length === 58, "the fixture note is the resize sentence Paper sends")
  assert(NOTE.length <= NOTE_MAX, "the fixture note sits inside the note bound")
  assert(
    Buffer.from(twoXJpeg()).toString("base64").length === 380648,
    "the measured 2x JPEG is 380648 base64 characters",
  )
  assert(380648 <= IMAGE_DATA_MAX, "the measured 2x image string sits inside the character bound")
  assert(TWO_X_JPEG_BYTES <= IMAGE_BYTES_MAX, "the measured 2x JPEG sits inside the byte bound")

  const freshDir = await scratchDir("paper-fetch-bound-note-")
  const fresh = await fetchArtboard(
    scriptedPaper({
      cacheDir: freshDir,
      listResources: () => listPayload(true),
      screenshot: () => shotPayload(jpeg, NOTE),
    }),
    ids(),
  )
  assert(fresh.kind === "fresh" && fresh.image.note === NOTE, "the fixture note still comes back on a fresh shot")
  assert(fresh.image.width === 8 && fresh.image.height === 6, "size still comes from the JPEG frame")

  const missingDir = await scratchDir("paper-fetch-bound-missing-")
  const missing = await fetchArtboard(
    scriptedPaper({
      cacheDir: missingDir,
      listResources: () => listPayload(true),
      screenshot: () => ({ content: [{ type: "text", text: "no image" }] }),
    }),
    ids(),
  )
  assert(missing.kind === "unavailable" && missing.reason === "bad-image", "a missing image is still bad-image")
  assert(await jpegMissing(missingDir), "a missing image writes no JPEG")

  const overString = paddedImageData(jpeg, IMAGE_DATA_MAX + 1)
  const overStringBody = `event: message\ndata: ${JSON.stringify({
    jsonrpc: "2.0",
    id: 3,
    result: {
      content: [
        { type: "image", mimeType: "image/jpeg", data: overString },
        { type: "text", text: NOTE },
      ],
    },
  })}\n\n`
  assert(
    Buffer.byteLength(overStringBody) < REPLY_BYTE_CAP,
    "an over-long image string still fits under the body cap",
  )
  const overStringDir = await scratchDir("paper-fetch-bound-string-")
  const overStringShot = await fetchArtboard(
    scriptedPaper({
      cacheDir: overStringDir,
      listResources: () => listPayload(true),
      screenshot: () => ({
        content: [
          { type: "image", mimeType: "image/jpeg", data: overString },
          { type: "text", text: NOTE },
        ],
      }),
    }),
    ids(),
  )
  assert(
    overStringShot.kind === "unavailable" && overStringShot.reason === "bad-image",
    "an over-long image string is bad-image",
  )
  assert(await jpegMissing(overStringDir), "an over-long image string writes no JPEG")
  assert(await sidecarMissing(overStringDir), "an over-long image string writes no sidecar")

  const atStringDir = await scratchDir("paper-fetch-bound-string-at-")
  const atString = await fetchArtboard(
    scriptedPaper({
      cacheDir: atStringDir,
      listResources: () => listPayload(true),
      screenshot: () => ({
        content: [
          { type: "image", mimeType: "image/jpeg", data: paddedImageData(jpeg, IMAGE_DATA_MAX) },
          { type: "text", text: NOTE },
        ],
      }),
    }),
    ids(),
  )
  assert(atString.kind === "fresh" && atString.image.note === NOTE, "an image string at the bound still stores")

  const heavy = new Uint8Array(IMAGE_BYTES_MAX + 1)
  heavy.set(jpeg)
  const heavyEncoded = Buffer.from(heavy).toString("base64")
  assert(heavyEncoded.length <= IMAGE_DATA_MAX, "an over-long JPEG still fits in the image string bound")
  const heavyDir = await scratchDir("paper-fetch-bound-bytes-")
  const heavyShot = await fetchArtboard(
    scriptedPaper({
      cacheDir: heavyDir,
      listResources: () => listPayload(true),
      screenshot: () => shotPayload(heavy, null),
    }),
    ids(),
  )
  assert(
    heavyShot.kind === "unavailable" && heavyShot.reason === "bad-image",
    "decoded image bytes over the bound are bad-image",
  )
  assert(await jpegMissing(heavyDir), "decoded image bytes over the bound write no JPEG")
  assert(await sidecarMissing(heavyDir), "decoded image bytes over the bound write no sidecar")

  const atBytes = new Uint8Array(IMAGE_BYTES_MAX)
  atBytes.set(jpeg)
  const atBytesDir = await scratchDir("paper-fetch-bound-bytes-at-")
  const atBytesShot = await fetchArtboard(
    scriptedPaper({
      cacheDir: atBytesDir,
      listResources: () => listPayload(true),
      screenshot: () => shotPayload(atBytes, null),
    }),
    ids(),
  )
  assert(atBytesShot.kind === "fresh", "decoded image bytes at the bound still store")
  assert(atBytesShot.image.byteLength === IMAGE_BYTES_MAX, "the stored shot keeps the bounded byte length")

  await boundFrameTests()
  await boundCountTests(jpeg)

  const overNote = "N".repeat(NOTE_MAX + 1)
  const overNoteDir = await scratchDir("paper-fetch-bound-note-over-")
  const overNoteShot = await fetchArtboard(
    scriptedPaper({
      cacheDir: overNoteDir,
      listResources: () => listPayload(true),
      screenshot: () => shotPayload(jpeg, overNote),
    }),
    ids(),
  )
  assert(overNoteShot.kind === "unavailable" && overNoteShot.reason === "bad-image", "an over-long note is bad-image")
  assert(await sidecarMissing(overNoteDir), "an over-long note writes no sidecar")
  assert(await jpegMissing(overNoteDir), "an over-long note writes no JPEG")

  const atNoteDir = await scratchDir("paper-fetch-bound-note-at-")
  const atNote = "N".repeat(NOTE_MAX)
  const atNoteShot = await fetchArtboard(
    scriptedPaper({
      cacheDir: atNoteDir,
      listResources: () => listPayload(true),
      screenshot: () => shotPayload(jpeg, atNote),
    }),
    ids(),
  )
  assert(atNoteShot.kind === "fresh" && atNoteShot.image.note === atNote, "a note at the bound still stores")

  const printedDir = await scratchDir("paper-fetch-bound-printed-")
  const printedBody = Buffer.from(
    `event: message\ndata: ${JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      result: shotPayload(jpeg, overNote),
    })}\n\n`,
    "utf8",
  )
  const printedPaper = await shotServer({ kind: "body", status: 200, body: printedBody })
  try {
    const printed = await runShot(script, printedDir, printedPaper.url)
    assert(printed.status === 2 && printed.stderr === "bad-image\n", "an over-long note fails the shot")
    assert(!printed.stdout.includes(overNote), "an over-long note is not printed")
    assert(await sidecarMissing(printedDir), "a printed over-long note writes no sidecar")
  } finally {
    await printedPaper.close()
  }
}

function namedList(name: string, id: string = FILE): unknown {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ resources: [{ id, name, type: "file", open: true, active: false }] }),
      },
    ],
  }
}

async function fileMissing(path: string): Promise<boolean> {
  try {
    await readFile(path)
    return false
  } catch {
    return true
  }
}

async function boundNameTests(): Promise<void> {
  const target = ids()
  const overName = "N".repeat(NAME_MAX + 1)
  const atName = "N".repeat(NAME_MAX)
  const overId = "A".repeat(ID_MAX + 1)
  const atId = "A".repeat(ID_MAX)
  assert(FILE.length <= ID_MAX && NODE.length <= ID_MAX, "the fixture ids sit inside the id bound")
  assert(parseFileId(atId) !== null && parseFileId(overId) === null, "a file id is bounded")
  assert(parseNodeId(atId) !== null && parseNodeId(overId) === null, "a node id is bounded")
  assert(parsePageId(atId) !== null && parsePageId(overId) === null, "a page id is bounded")

  const overDir = await scratchDir("paper-fetch-bound-name-over-")
  const overProjects = await listProjects(
    scriptedPaper({ cacheDir: overDir, listResources: () => namedList(overName) }),
  )
  assert(
    overProjects.kind === "unavailable" && overProjects.reason === "bad-payload",
    "an over-long project name is bad-payload",
  )
  assert(await fileMissing(join(overDir, "projects.json")), "an over-long project name writes no list")

  const overIdDir = await scratchDir("paper-fetch-bound-id-over-")
  const overIdProjects = await listProjects(
    scriptedPaper({ cacheDir: overIdDir, listResources: () => namedList("Audiol", overId) }),
  )
  assert(
    overIdProjects.kind === "unavailable" && overIdProjects.reason === "bad-payload",
    "an over-long project id is bad-payload",
  )
  assert(await fileMissing(join(overIdDir, "projects.json")), "an over-long project id writes no list")

  const atDir = await scratchDir("paper-fetch-bound-name-at-")
  const atSource = scriptedPaper({ cacheDir: atDir, listResources: () => namedList(atName, atId) })
  const atProjects = await listProjects(atSource)
  assert(
    atProjects.kind === "fresh" && atProjects.index.resources[0]?.name === atName && atProjects.index.resources[0]?.id === atId,
    "a name and an id at the bound still load",
  )
  const atStored = await readProjects(atSource)
  assert(atStored.kind === "cached", "a stored name at the bound is read back")

  // A list that was good, then a reply with an over-long name: the good list stays.
  const keepDir = await scratchDir("paper-fetch-bound-name-keep-")
  let longNow = false
  const keepSource = scriptedPaper({
    cacheDir: keepDir,
    listResources: () => (longNow ? namedList(overName) : namedList("Audiol")),
  })
  const first = await listProjects(keepSource)
  assert(first.kind === "fresh", "the first list loads")
  const before = await readFile(join(keepDir, "projects.json"))
  longNow = true
  const second = await listProjects(keepSource)
  assert(second.kind === "cached", "an over-long name falls back to the stored list")
  const after = await readFile(join(keepDir, "projects.json"))
  assert(Buffer.from(before).equals(Buffer.from(after)), "an over-long name leaves the stored list in place")

  // A stored list that carries an over-long name is treated as missing.
  const staleDir = await scratchDir("paper-fetch-bound-name-stored-")
  await writeFile(
    join(staleDir, "projects.json"),
    JSON.stringify({ truncated: false, resources: [{ kind: "closed-file", id: FILE, name: overName, folder: null }] }),
  )
  const stale = await readProjects(
    scriptedPaper({
      cacheDir: staleDir,
      listResources: () => {
        throw new Error("connection refused")
      },
    }),
  )
  assert(stale.kind === "unavailable", "a stored over-long name is not served")

  const pageDir = await scratchDir("paper-fetch-bound-page-")
  let pageName = overName
  let boardName = overName
  const catalog = scriptedPaper({
    cacheDir: pageDir,
    listResources: () => listPayload(true),
    basicInfo: (asked) =>
      asked.pageId === undefined
        ? basicPayload({ pages: [{ type: "page", id: "p-1-0", name: pageName }] })
        : basicPayload({ pageId: asked.pageId, artboards: [{ id: NODE, name: boardName, width: 400, height: 300 }] }),
  })
  const pageId = parsePageId("p-1-0")
  assert(pageId !== null, "the fixture page id parses")
  const overPages = await listPages(catalog, target.fileId, false)
  assert(overPages.kind === "unavailable" && overPages.reason === "bad-payload", "an over-long page name is bad-payload")
  assert(await fileMissing(join(pageDir, "pages", `${FILE}.json`)), "an over-long page name writes no catalog")
  const overBoards = await listArtboards(catalog, target.fileId, pageId, false)
  assert(
    overBoards.kind === "unavailable" && overBoards.reason === "bad-payload",
    "an over-long artboard name is bad-payload",
  )
  assert(
    await fileMissing(join(pageDir, "artboards", FILE, "p-1-0.json")),
    "an over-long artboard name writes no catalog",
  )
  pageName = atName
  boardName = atName
  const atPages = await listPages(catalog, target.fileId, false)
  assert(atPages.kind === "fresh" && atPages.catalog.pages[0]?.name === atName, "a page name at the bound still loads")
  const atBoards = await listArtboards(catalog, target.fileId, pageId, false)
  assert(
    atBoards.kind === "fresh" && atBoards.catalog.artboards[0]?.name === atName,
    "an artboard name at the bound still loads",
  )

  // A stored catalog with an over-long name is skipped, and Paper is asked again.
  await writeFile(
    join(pageDir, "pages", `${FILE}.json`),
    JSON.stringify({ fileId: FILE, pages: [{ id: "p-1-0", name: overName, order: 0 }] }),
  )
  const reread = await listPages(catalog, target.fileId, false)
  assert(reread.kind === "fresh", "a stored over-long page name is not served")
}

async function qmlFiles(root: string): Promise<string[]> {
  const found: string[] = []
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.name.endsWith(".qml")) found.push(full)
    }
  }
  await walk(root)
  return found
}

runTests().catch((err) => {
  console.error(err)
  process.exit(1)
})
