import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { pathToFileURL } from "node:url";

/** The card's size in CSS pixels, rendered at 2x so it stays sharp on high-density screens. */
export const CARD_PNG = { width: 2400, height: 1260 } as const;

const TIMEOUT_MS = 30_000;

const MAC_APPS = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser", "Arc"];
const LINUX_COMMANDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];
const WINDOWS_EXES = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"];

type Env = Readonly<Record<string, string | undefined>>;

/** Where a Chromium-family browser usually lives, most preferred first. */
export function browserCandidates(platform: NodeJS.Platform, env: Env): string[] {
  switch (platform) {
    case "darwin": {
      const dirs = ["/Applications", ...(env.HOME ? [posix.join(env.HOME, "Applications")] : [])];
      return MAC_APPS.flatMap((app) => dirs.map((dir) => posix.join(dir, `${app}.app`, "Contents", "MacOS", app)));
    }
    case "win32": {
      const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((root) => root !== undefined);
      return WINDOWS_EXES.flatMap((exe) => roots.map((root) => win32.join(root, exe)));
    }
    default: {
      const dirs = (env.PATH ?? "").split(posix.delimiter).filter(Boolean);
      return LINUX_COMMANDS.flatMap((command) => dirs.map((dir) => posix.join(dir, command)));
    }
  }
}

/** AGENTTAB_BROWSER, when set, is the only browser considered. */
export function findBrowser(platform: NodeJS.Platform, env: Env, isFile: (path: string) => boolean): string | null {
  const candidates = env.AGENTTAB_BROWSER ? [env.AGENTTAB_BROWSER] : browserCandidates(platform, env);
  return candidates.find(isFile) ?? null;
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Width and height from a PNG's IHDR chunk, or null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((byte, i) => bytes[i] !== byte)) return null;
  if (new TextDecoder().decode(bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Screenshots the SVG with a headless browser and writes the PNG to `out`. Throws when the browser fails. */
export function rasterize(svg: string, out: string, browser: string): void {
  const dir = mkdtempSync(join(tmpdir(), "agenttab-"));
  try {
    const source = join(dir, "card.svg");
    const shot = join(dir, "card.png");
    writeFileSync(source, svg);
    const args = [
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${join(dir, "profile")}`,
      `--window-size=${CARD_PNG.width / 2},${CARD_PNG.height / 2}`,
      "--force-device-scale-factor=2",
      `--screenshot=${shot}`,
      pathToFileURL(source).href,
    ];
    try {
      execFileSync(browser, args, { stdio: "ignore", timeout: TIMEOUT_MS });
    } catch (error) {
      const { code, status } = error as NodeJS.ErrnoException & { status?: number | null };
      if (code === "ETIMEDOUT") throw new Error(`it took longer than ${TIMEOUT_MS / 1000}s`);
      throw new Error(typeof status === "number" ? `it exited with status ${status}` : (code ?? String(error)));
    }
    const size = isFile(shot) ? pngSize(readFileSync(shot)) : null;
    if (size === null) throw new Error("it wrote no PNG");
    if (size.width !== CARD_PNG.width || size.height !== CARD_PNG.height) {
      throw new Error(`it wrote ${size.width}x${size.height}, not ${CARD_PNG.width}x${CARD_PNG.height}`);
    }
    copyFileSync(shot, out);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Puts the PNG on the macOS clipboard, ready to paste into a post. */
export function copyPng(path: string): void {
  execFileSync(
    "osascript",
    ["-e", "on run argv", "-e", "set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)", "-e", "end run", path],
    { stdio: "ignore", timeout: 10_000 },
  );
}
