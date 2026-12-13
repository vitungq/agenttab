import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import { findBrowser, isFile, pngSize } from "../src/card-png.ts";

const onDisk = (...paths: string[]) => (path: string) => paths.includes(path);

const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
const brave = "/Users/me/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const arc = "/Applications/Arc.app/Contents/MacOS/Arc";

test("on macOS the first installed browser wins, Chrome before Edge, Brave and Arc", () => {
  const env = { HOME: "/Users/me" };
  assert.equal(findBrowser("darwin", env, onDisk(arc, edge, chrome)), chrome);
  assert.equal(findBrowser("darwin", env, onDisk(arc, edge)), edge);
  assert.equal(findBrowser("darwin", env, onDisk(arc, brave)), brave);
  assert.equal(findBrowser("darwin", env, onDisk(arc)), arc);
  assert.equal(findBrowser("darwin", env, onDisk("/Applications/Chromium.app/Contents/MacOS/Chromium")), "/Applications/Chromium.app/Contents/MacOS/Chromium");
});

test("on Linux browsers are looked up on PATH", () => {
  const env = { PATH: "/usr/local/bin:/usr/bin:/snap/bin" };
  assert.equal(findBrowser("linux", env, onDisk("/snap/bin/chromium", "/usr/bin/chromium-browser")), "/snap/bin/chromium");
  assert.equal(findBrowser("linux", env, onDisk("/usr/bin/microsoft-edge")), "/usr/bin/microsoft-edge");
  assert.equal(findBrowser("linux", env, onDisk("/usr/bin/google-chrome", "/snap/bin/chromium")), "/usr/bin/google-chrome");
  assert.equal(findBrowser("linux", env, onDisk("/opt/google/chrome/chrome")), null);
});

test("on Windows Chrome and Edge are found under Program Files", () => {
  const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)" };
  const edgeExe = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  const chromeExe = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  assert.equal(findBrowser("win32", env, onDisk(edgeExe)), edgeExe);
  assert.equal(findBrowser("win32", env, onDisk(edgeExe, chromeExe)), chromeExe);
});

test("AGENTTAB_BROWSER overrides discovery, and a wrong path finds nothing", () => {
  const custom = "/opt/thorium/thorium";
  assert.equal(findBrowser("darwin", { AGENTTAB_BROWSER: custom }, onDisk(chrome, custom)), custom);
  assert.equal(findBrowser("darwin", { AGENTTAB_BROWSER: "/nope" }, onDisk(chrome)), null);
  assert.equal(findBrowser("darwin", { AGENTTAB_BROWSER: "" }, onDisk(chrome)), chrome);
});

test("no browser installed finds nothing", () => {
  assert.equal(findBrowser("darwin", { HOME: "/Users/me" }, onDisk()), null);
  assert.equal(findBrowser("linux", {}, onDisk("/usr/bin/google-chrome")), null);
});

test("pngSize reads width and height from the IHDR chunk", () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000960000004ec08060000", "hex");
  assert.deepEqual(pngSize(png), { width: 2400, height: 1260 });
  assert.equal(pngSize(Buffer.from("<svg/>")), null);
  assert.equal(pngSize(png.subarray(0, 20)), null);
});

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures = fileURLToPath(new URL("fixtures/claude", import.meta.url));

function agenttabCard(t: TestContext, env: Record<string, string>, ...args: string[]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agenttab-png-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = spawnSync(process.execPath, [cli, "card", "--since", "2026-11-01", ...args], {
    cwd: dir,
    env: { ...process.env, CLAUDE_CONFIG_DIR: fixtures, TZ: "UTC", ...env },
    encoding: "utf8",
  });
  return { ...run, dir, files: readdirSync(dir).sort(), lines: run.stdout.trimEnd().split("\n") };
}

test("with no browser the card keeps the SVG, says how to get a PNG, and exits 0", (t) => {
  const run = agenttabCard(t, { AGENTTAB_BROWSER: "/nonexistent/chrome" });
  assert.equal(run.status, 0);
  assert.equal(run.files.length, 1);
  assert.match(run.files[0]!, /^agenttab-card-\d{4}-\d{2}-\d{2}\.svg$/);
  assert.equal(run.lines[0], join(run.dir, run.files[0]!));
  assert.match(run.lines.at(-1)!, /AGENTTAB_BROWSER/);
  assert.match(run.lines.at(-1)!, /screenshot/);
});

test("a browser that fails leaves the SVG and exits 0", { skip: process.platform === "win32" }, (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agenttab-fake-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fake = join(dir, "chrome");
  writeFileSync(fake, "#!/bin/sh\nexit 1\n");
  chmodSync(fake, 0o755);
  const run = agenttabCard(t, { AGENTTAB_BROWSER: fake });
  assert.equal(run.status, 0);
  assert.ok(run.files.every((file) => file.endsWith(".svg")));
  assert.match(run.lines.at(-1)!, /^Couldn't make the PNG .*exited with status 1.*screenshot/);
});

test("--copy needs the PNG", (t) => {
  assert.equal(agenttabCard(t, {}, "--copy", "--svg-only").status, 2);
});

const browser = findBrowser(process.platform, process.env, isFile);

test("agenttab card writes a 2400x1260 PNG next to the SVG", { skip: browser === null && "no Chromium-family browser here" }, (t) => {
  const run = agenttabCard(t, {}, "--out", "card.svg");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.files, ["card.png", "card.svg"]);
  assert.deepEqual(pngSize(readFileSync(join(run.dir, "card.png"))), { width: 2400, height: 1260 });
  assert.deepEqual(run.lines.slice(0, 2), [join(run.dir, "card.png"), join(run.dir, "card.svg")]);
  assert.match(run.lines.at(-1)!, /^Attach the PNG/);
  assert.doesNotMatch(run.stdout, /screenshot/);

  const svgOnly = agenttabCard(t, {}, "--svg-only");
  assert.ok(svgOnly.files.every((file) => file.endsWith(".svg")));
});
