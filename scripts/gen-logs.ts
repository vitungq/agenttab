// Writes a synthetic ~/.claude/projects tree for benchmarks: many projects and sessions shaped like real
// Claude Code transcripts (split assistant rows, large tool results, subagents, attachments), spread over
// 120 days with file mtimes set to each session's last row.
// Usage: node scripts/gen-logs.ts <out-dir> <size, e.g. 200MB or 2GB> [--big-file]
// --big-file adds one 700MB session, past what a single JavaScript string can hold.
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, utimesSync, writeSync } from "node:fs";
import { join } from "node:path";

const [out, sizeArg] = process.argv.slice(2);
if (!out || !sizeArg) throw new Error("usage: gen-logs.ts <out-dir> <size> [--big-file]");
const units: Record<string, number> = { KB: 1e3, MB: 1e6, GB: 1e9 };
const sizeMatch = /^(\d+(?:\.\d+)?)(KB|MB|GB)$/i.exec(sizeArg);
if (!sizeMatch) throw new Error(`size like 200MB or 2GB (got ${sizeArg})`);
const target = Number(sizeMatch[1]) * units[sizeMatch[2]!.toUpperCase()]!;
const bigFile = process.argv.includes("--big-file");

let seed = 42;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
/** Heavy-tailed sizes: median near `median`, a long tail up to `max`. */
const tail = (median: number, max: number) => Math.min(max, Math.round(median * Math.exp((random() - 0.5) * 4) ** 1.6));

const FILLER = "const usageOf = (row) => row.message?.tokens ?? 0; // the quick brown fox jumps over the lazy dog\n".repeat(20_000);
const text = (n: number) => FILLER.slice(0, n);

const MODELS = [
  ...Array(14).fill("claude-opus-5-5"),
  ...Array(3).fill("claude-haiku-5-5"),
  "claude-sonnet-4-6",
  "claude-sonnet-5-5",
  "claude-fable-5-2",
] as string[];

// A few real git repos so repo resolution runs git like it does on a developer machine.
const reposDir = join(out, "repos");
mkdirSync(reposDir, { recursive: true });
const repos: string[] = [];
for (let i = 0; i < 12; i++) {
  const repo = join(reposDir, `repo-${i}`);
  mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", `git@github.com:acme/repo-${i}.git`]);
  repos.push(repo);
}

const projectsDir = join(out, "claude", "projects");
const projectCount = Math.max(8, Math.round(target / 8e6));
const now = Date.parse("2026-12-13T12:00:00Z");
const DAY = 86_400_000;
let written = 0;
let rows = 0;

function cwdFor(project: number): string {
  if (project % 3 === 0) return repos[project % repos.length]!;
  if (project % 3 === 1) return `/nonexistent-agenttab-bench/conductor/workspaces/app-${project % 40}/city-${project}`;
  return `/nonexistent-agenttab-bench/code/service-${project}`;
}

function writeSession(path: string, cwd: string, bytes: number, startMs: number, sessionId: string): number {
  const fd = openSync(path, "w");
  let size = 0;
  let ts = startMs;
  let turn = 0;
  const branch = pick(["main", "feat/login", `fix/bug-${int(1, 50)}`, "ünïcode/ブランチ", "release/2026.12"]);
  const model = pick(MODELS);
  let pending: string[] = [];
  const flush = () => {
    const chunk = pending.join("");
    writeSync(fd, chunk);
    size += Buffer.byteLength(chunk);
    pending = [];
  };
  const push = (row: object) => {
    pending.push(`${JSON.stringify(row)}\n`);
    rows++;
    if (pending.length >= 256) flush();
  };
  const base = () => ({ parentUuid: null, isSidechain: false, userType: "external", cwd, sessionId, version: "2.1.300", gitBranch: branch });
  while (size < bytes) {
    turn++;
    ts += int(2, 240) * 1000;
    const timestamp = new Date(ts).toISOString();
    push({ ...base(), type: "user", timestamp, uuid: `${sessionId}-u${turn}`, message: { role: "user", content: text(tail(300, 4000)) } });
    const id = `msg_${sessionId.slice(0, 8)}_${turn}`;
    const prompt = int(5_000, model === "claude-haiku-5-5" ? 260_000 : 400_000);
    const cacheRead = Math.round(prompt * 0.92);
    const cacheWrite = prompt - cacheRead - 3;
    const usage = {
      input_tokens: 3,
      cache_creation_input_tokens: cacheWrite,
      cache_read_input_tokens: cacheRead,
      output_tokens: int(20, 6000),
      server_tool_use: { web_search_requests: random() < 0.02 ? 1 : 0, web_fetch_requests: 0 },
      service_tier: "standard",
      cache_creation: { ephemeral_1h_input_tokens: cacheWrite, ephemeral_5m_input_tokens: 0 },
      inference_geo: "",
      speed: model === "claude-fable-5-2" && random() < 0.5 ? "fast" : "standard",
    };
    const withIterations = { ...usage, iterations: [{ ...usage, type: "message" }] };
    const parts = int(1, 3);
    for (let p = 0; p < parts; p++) {
      push({
        ...base(),
        type: "assistant",
        timestamp: new Date(ts + p * 300).toISOString(),
        uuid: `${sessionId}-a${turn}-${p}`,
        requestId: `req_${sessionId.slice(0, 8)}_${turn}`,
        message: { id, model, role: "assistant", type: "message", content: [{ type: "text", text: text(tail(600, 30_000)) }], usage: withIterations },
      });
    }
    push({ ...base(), type: "user", timestamp, uuid: `${sessionId}-t${turn}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_x", content: text(tail(4000, 1_400_000)) }] } });
    if (turn % 5 === 0) push({ ...base(), type: "attachment", timestamp, attachment: { type: "file", content: text(tail(3000, 200_000)) } });
    if (turn % 7 === 0) push({ type: "queue-operation", operation: "enqueue", timestamp, sessionId });
  }
  flush();
  closeSync(fd);
  const end = new Date(Math.min(ts, now));
  utimesSync(path, end, end);
  return size;
}

let project = 0;
while (written < target) {
  const cwd = cwdFor(project % projectCount);
  const dir = join(projectsDir, cwd.replace(/[/.]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const sessionId = `${String(project).padStart(4, "0")}${Math.floor(random() * 1e12).toString(16).padStart(12, "0")}-0000-0000-0000-000000000000`;
  const start = now - Math.floor(random() * 120 * DAY);
  const big = bigFile && project === 3;
  const bytes = big ? 700e6 : tail(300e3, 20e6);
  written += writeSession(join(dir, `${sessionId}.jsonl`), cwd, bytes, start, sessionId);
  if (random() < 0.3) {
    const sub = join(dir, sessionId, "subagents");
    mkdirSync(sub, { recursive: true });
    written += writeSession(join(sub, `agent-${project}.jsonl`), cwd, tail(400e3, 5e6), start + 60_000, sessionId);
  }
  project++;
}
process.stdout.write(`${(written / 1e6).toFixed(0)}MB, ${rows} rows, ${project} sessions in ${projectsDir}\n`);
