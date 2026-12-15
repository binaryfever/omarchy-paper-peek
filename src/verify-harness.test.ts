import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    console.error(`assert failed: ${message}`)
    process.exit(1)
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const harness = join(here, "../.cursor/skills/verify-paper-peek/verify-paper-peek")
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

type Layout = {
  root: string
  bin: string
  state: string
  config: string
  runtime: string
  evidence: string
  servers: Server[]
}

function listen(path: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(path, () => resolve(server))
  })
}

function writeExec(path: string, body: string): void {
  writeFileSync(path, body)
  chmodSync(path, 0o755)
}

async function layout(options?: { section?: string; visible?: boolean; x?: number; origin?: string }): Promise<Layout> {
  const root = mkdtempSync(join(tmpdir(), "paper-peek-verify-"))
  const bin = join(root, "bin")
  const state = join(root, "state")
  const config = join(root, "config")
  const runtime = join(root, "runtime")
  const evidence = join(root, "evidence")
  const plugin = join(config, "omarchy/plugins/binaryfever.paper-peek")
  mkdirSync(bin, { recursive: true })
  mkdirSync(state, { recursive: true })
  mkdirSync(plugin, { recursive: true })
  mkdirSync(runtime, { recursive: true })
  mkdirSync(evidence, { recursive: true })

  const section = options?.section ?? "right"
  const visible = options?.visible ?? true
  const x = options?.x ?? 400
  const origin = options?.origin ?? "0"
  writeFileSync(
    join(plugin, "manifest.json"),
    JSON.stringify({ id: "binaryfever.paper-peek", version: "0.1.4", kinds: ["bar-widget", "overlay"] }),
  )
  writeFileSync(
    join(state, "geometry.json"),
    JSON.stringify([
      { id: "binaryfever.paper-peek", section, visible, x, y: 0, width: 21, height: 26 },
    ]),
  )
  writeFileSync(
    join(state, "plugins.json"),
    JSON.stringify([
      { id: "binaryfever.paper-peek", enabled: true, active: false, kinds: ["bar-widget", "overlay"] },
    ]),
  )
  writeFileSync(
    join(state, "monitors.json"),
    JSON.stringify([{ name: "HDMI-A-1", x: Number(origin), y: Number(origin), width: 2400, height: 1350, scale: 1.6 }]),
  )
  writeFileSync(
    join(state, "clients.json"),
    JSON.stringify([{ address: "0x1", class: "kitty", title: "shell", floating: false, at: [0, 38], size: [800, 600] }]),
  )
  writeFileSync(
    join(state, "clients-moved.json"),
    JSON.stringify([{ address: "0x1", class: "kitty", title: "shell", floating: false, at: [10, 38], size: [800, 600] }]),
  )
  writeFileSync(join(state, "layer"), "0\n")
  writeFileSync(join(state, "client-reads"), "0\n")
  writeFileSync(join(state, "calls"), "")
  writeFileSync(join(state, "sample.png"), png)
  writeFileSync(
    join(state, "layers-open.json"),
    JSON.stringify({
      "HDMI-A-1": { levels: { "2": [{ namespace: "binaryfever-paper-peek", x: 0, y: 26, w: 2400, h: 1324 }] } },
    }),
  )
  writeFileSync(join(state, "layers-closed.json"), JSON.stringify({ "HDMI-A-1": { levels: { "2": [] } } }))

  writeExec(
    join(bin, "omarchy"),
    `#!/bin/bash
set -euo pipefail
if [[ \${FAKE_VALIDATE_FAIL:-} == 1 && $1 == plugin && $2 == validate ]]; then
  echo "validate failed" >&2
  exit 1
fi
if [[ $1 == plugin && $2 == validate ]]; then
  exit 0
fi
if [[ $1 == plugin && $2 == list ]]; then
  cat "${state}/plugins.json"
  exit 0
fi
echo "unexpected omarchy $*" >&2
exit 1
`,
  )
  writeExec(
    join(bin, "omarchy-shell"),
    `#!/bin/bash
set -euo pipefail
printf '%s\\n' "$*" >>"${state}/calls"
if [[ $1 == shell && $2 == ping ]]; then
  printf '%s\\n' ok
  exit 0
fi
if [[ $1 == shell && $2 == debugBarGeometry ]]; then
  cat "${state}/geometry.json"
  exit 0
fi
if [[ $1 == binaryfever.paper-peek && $2 == open ]]; then
  printf '%s\\n' open
  printf '%s\\n' 1 >"${state}/layer"
  exit 0
fi
if [[ $1 == binaryfever.paper-peek && $2 == close ]]; then
  printf '%s\\n' ok
  printf '%s\\n' 0 >"${state}/layer"
  exit 0
fi
if [[ $1 == binaryfever.paper-peek && $2 == undock ]]; then
  printf '%s\\n' closed
  exit 0
fi
echo "unexpected omarchy-shell $*" >&2
exit 1
`,
  )
  writeExec(
    join(bin, "hyprctl"),
    `#!/bin/bash
set -euo pipefail
case $1 in
  monitors)
    cat "${state}/monitors.json"
    ;;
  clients)
    n=$(cat "${state}/client-reads")
    printf '%s\\n' "$((n + 1))" >"${state}/client-reads"
    if [[ \${FAKE_MOVE_CLIENTS:-} == 1 && $((n + 1)) -gt 1 ]]; then
      cat "${state}/clients-moved.json"
    elif [[ \${FAKE_DOCK:-} == 1 ]]; then
      printf '%s\\n' '[{"address":"0x2","class":"org.quickshell","title":"Paper Peek","floating":false,"at":[10,38],"size":[960,800]}]'
    else
      cat "${state}/clients.json"
    fi
    ;;
  layers)
    if [[ $(tr -d '[:space:]' <"${state}/layer") == 1 ]]; then
      cat "${state}/layers-open.json"
    else
      cat "${state}/layers-closed.json"
    fi
    ;;
  *)
    echo "unexpected hyprctl $*" >&2
    exit 1
    ;;
esac
`,
  )
  writeExec(
    join(bin, "grim"),
    `#!/bin/bash
set -euo pipefail
out="\${@: -1}"
if [[ \${FAKE_BAD_PNG:-} == 1 ]]; then
  printf '%s\\n' nope >"$out"
  exit 0
fi
if [[ \${FAKE_GRIM_HANG:-} == 1 ]]; then
  sleep 30
fi
cp "${state}/sample.png" "$out"
`,
  )
  writeExec(
    join(bin, "tesseract"),
    `#!/bin/bash
set -euo pipefail
printf '%s\\n' "not words"
`,
  )

  const wayland = await listen(join(runtime, "wayland-test"))
  const shell = await listen(join(runtime, "omarchy-shell-test.sock"))
  return { root, bin, state, config, runtime, evidence, servers: [wayland, shell] }
}

function envOf(box: Layout, extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: `${box.bin}:${process.env.PATH ?? ""}`,
    HOME: join(box.root, "home"),
    XDG_CONFIG_HOME: box.config,
    XDG_STATE_HOME: box.evidence,
    XDG_RUNTIME_DIR: box.runtime,
    WAYLAND_DISPLAY: "wayland-test",
    ...extra,
  }
}

function run(box: Layout, args: string[], extra?: Record<string, string>) {
  return spawnSync(harness, args, { env: envOf(box, extra), encoding: "utf8" })
}

function evidenceDir(stdout: string): string {
  const line = stdout.split("\n").find((item) => item.startsWith("evidence: "))
  assert(line !== undefined, `stdout names an evidence directory:\n${stdout}`)
  return line.slice("evidence: ".length).trim()
}

function calls(box: Layout): string {
  return readFileSync(join(box.state, "calls"), "utf8")
}

async function closeLayout(box: Layout): Promise<void> {
  await Promise.all(box.servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
  rmSync(box.root, { recursive: true, force: true })
}

async function runTests(): Promise<void> {
  const right = await layout()
  try {
    const doctor = run(right, ["doctor"])
    assert(doctor.status === 0, `doctor on the right icon exits 0\n${doctor.stderr}`)
    assert(doctor.stdout.includes("verdict: worth-driving"), "doctor is worth driving")
    assert(doctor.stdout.includes("mark: icon"), "doctor names the icon")
    assert(doctor.stdout.includes("section: right"), "doctor records the right section")
    assert(doctor.stdout.includes("active: false"), "active false is still reported")

    const driven = run(right, ["drive", "bar-icon"])
    assert(driven.status === 0, `bar-icon passes\n${driven.stdout}\n${driven.stderr}`)
    const dir = evidenceDir(driven.stdout)
    const result = readFileSync(join(dir, "result.txt"), "utf8")
    assert(result.includes("feature: bar-icon"), "result names bar-icon")
    assert(result.includes("entry: top-bar"), "result names the bar entry")
    assert(result.includes("section: right"), "result records the section")
    assert(result.includes("png: valid"), "result accepts the png")
    assert(result.includes("tiled_clients: unchanged"), "result keeps tiled clients")
    assert(result.includes("result: pass"), "result passes")
    assert(readFileSync(join(dir, "crop.txt"), "utf8").trim() === "398,0 25x28", "crop pads the slot by 2px")
    assert(readFileSync(join(dir, "bar-icon.ocr.txt"), "utf8").includes("not words"), "ocr is stored")
    assert(!readFileSync(join(dir, "bar-icon.ocr.txt"), "utf8").includes("Paper Peek"), "ocr is not the old label")
    const pngBytes = readFileSync(join(dir, "bar-icon.png"))
    assert(pngBytes[0] === 0x89 && pngBytes[1] === 0x50, "the crop is a png")

    const retired = run(right, ["drive", "bar-label"])
    assert(retired.status === 1, "bar-label is retired")
    assert(retired.stderr.includes("drive bar-icon"), "the retirement names the icon drive")

    const drawer = run(right, ["drive", "drawer"])
    assert(drawer.status === 0, `drawer passes\n${drawer.stdout}\n${drawer.stderr}`)
    const drawerDir = evidenceDir(drawer.stdout)
    const drawerResult = readFileSync(join(drawerDir, "result.txt"), "utf8")
    assert(drawerResult.includes("feature: drawer"), "drawer result names the drawer")
    assert(drawerResult.includes("opened_by_drive: yes"), "the drive opened a closed drawer")
    assert(drawerResult.includes("restored: yes"), "the drive closed what it opened")
    assert(drawerResult.includes("layer: binaryfever-paper-peek"), "the layer namespace is recorded")
    assert(drawerResult.includes("tiled_clients: unchanged"), "the drawer left tiled clients")
    assert(readFileSync(join(drawerDir, "ipc-open.txt"), "utf8").trim() === "open", "open returned open")
    assert(readFileSync(join(drawerDir, "ipc-close.txt"), "utf8").trim() === "ok", "close returned ok")
    assert(
      readFileSync(join(drawerDir, "layers-open.json"), "utf8").includes("binaryfever-paper-peek"),
      "the open snapshot names the layer",
    )
    assert(
      !readFileSync(join(drawerDir, "layers.json"), "utf8").includes("binaryfever-paper-peek"),
      "the last layer read is after close",
    )
    assert(readFileSync(join(right.state, "layer"), "utf8").trim() === "0", "the layer is gone after the drive")
  } finally {
    await closeLayout(right)
  }

  const edge = await layout({ x: 0 })
  try {
    const driven = run(edge, ["drive", "bar-icon"])
    assert(driven.status === 0, `a slot at the origin still passes\n${driven.stderr}`)
    const dir = evidenceDir(driven.stdout)
    assert(readFileSync(join(dir, "crop.txt"), "utf8").trim() === "0,0 23x28", "the left pad drops at the origin")
  } finally {
    await closeLayout(edge)
  }

  const left = await layout({ section: "left" })
  try {
    const doctor = run(left, ["doctor"])
    assert(doctor.status === 0, "a user-moved left slot is still worth driving")
    assert(doctor.stdout.includes("section: left"), "doctor records left when the bar has it there")
  } finally {
    await closeLayout(left)
  }

  const hidden = await layout({ visible: false })
  try {
    const doctor = run(hidden, ["doctor"])
    assert(doctor.status === 1, "a hidden slot is a refusal")
    assert(doctor.stderr.includes("not visible"), "the refusal says the widget is not visible")
  } finally {
    await closeLayout(hidden)
  }

  const shifted = await layout({ origin: "10" })
  try {
    const doctor = run(shifted, ["doctor"])
    assert(doctor.status === 1, "a monitor that is not at the origin is a refusal")
    assert(doctor.stderr.includes("monitor origin"), "the refusal names the origin")
  } finally {
    await closeLayout(shifted)
  }

  const badPng = await layout()
  try {
    const driven = run(badPng, ["drive", "bar-icon"], { FAKE_BAD_PNG: "1" })
    assert(driven.status === 1, "a crop that is not a png fails")
    const dir = evidenceDir(driven.stdout)
    const result = readFileSync(join(dir, "result.txt"), "utf8")
    assert(result.includes("png: invalid"), "the result says the png is invalid")
    assert(result.includes("result: fail"), "the result fails")
  } finally {
    await closeLayout(badPng)
  }

  const moved = await layout()
  try {
    const driven = run(moved, ["drive", "bar-icon"], { FAKE_MOVE_CLIENTS: "1" })
    assert(driven.status === 1, "moved tiled clients fail the bar drive")
    const dir = evidenceDir(driven.stdout)
    assert(readFileSync(join(dir, "result.txt"), "utf8").includes("tiled_clients: moved"), "the result records the move")
  } finally {
    await closeLayout(moved)
  }

  const already = await layout()
  try {
    writeFileSync(join(already.state, "layer"), "1\n")
    const driven = run(already, ["drive", "drawer"])
    assert(driven.status === 0, `an already-open drawer passes\n${driven.stdout}\n${driven.stderr}`)
    const dir = evidenceDir(driven.stdout)
    const result = readFileSync(join(dir, "result.txt"), "utf8")
    assert(result.includes("opened_by_drive: no"), "the drive did not open it")
    assert(result.includes("restored: left-open"), "the drive left it open")
    assert(!calls(already).includes("binaryfever.paper-peek open"), "open was not called")
    assert(!calls(already).includes("binaryfever.paper-peek close"), "close was not called")
    assert(readFileSync(join(already.state, "layer"), "utf8").trim() === "1", "the layer stayed mapped")
  } finally {
    await closeLayout(already)
  }

  const dockMode = await layout()
  try {
    mkdirSync(join(dockMode.config, "paper-peek"), { recursive: true })
    writeFileSync(join(dockMode.config, "paper-peek/settings.json"), JSON.stringify({ defaultMode: "dock" }))
    const driven = run(dockMode, ["drive", "drawer"])
    assert(driven.status === 1, "defaultMode dock refuses the drawer drive")
    const dir = evidenceDir(driven.stdout)
    assert(
      readFileSync(join(dir, "result.txt"), "utf8").includes("defaultMode is dock"),
      "the refusal names defaultMode",
    )
    assert(!calls(dockMode).includes("binaryfever.paper-peek open"), "open was not called for dock mode")
  } finally {
    await closeLayout(dockMode)
  }

  const docked = await layout()
  try {
    const driven = run(docked, ["drive", "drawer"], { FAKE_DOCK: "1" })
    assert(driven.status === 1, "an open Paper Peek window refuses the drawer drive")
    const dir = evidenceDir(driven.stdout)
    assert(
      readFileSync(join(dir, "result.txt"), "utf8").includes("does not undock"),
      "the refusal leaves the dock alone",
    )
    assert(!calls(docked).includes("binaryfever.paper-peek"), "no ipc was sent")
  } finally {
    await closeLayout(docked)
  }

  const scratch = await layout()
  try {
    const owned = join("/tmp/paper-peek-verify", "owned-test")
    mkdirSync(owned, { recursive: true })
    writeFileSync(join(owned, "owned-by-verify-paper-peek"), "owned-test\n")
    const kept = join(scratch.evidence, "paper-peek/verify-evidence/kept")
    mkdirSync(kept, { recursive: true })
    writeFileSync(join(kept, "bar-icon.png"), png)
    const cleaned = run(scratch, ["cleanup"])
    assert(cleaned.status === 0, "cleanup exits 0")
    assert(cleaned.stdout.includes("scratch removed:"), "cleanup reports the scratch root")
    assert(!existsSync(owned), "cleanup removes a marked scratch directory")
    assert(existsSync(join(kept, "bar-icon.png")), "cleanup leaves evidence in place")
  } finally {
    await closeLayout(scratch)
  }
}

runTests()
  .then(() => {
    console.log("verify-harness.test.ts: ok")
  })
  .catch((error: unknown) => {
    console.error(error)
    process.exit(1)
  })
