import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixtures = fileURLToPath(new URL("fixtures/claude", import.meta.url));

interface Row {
  key: string;
  costUsd: number;
  sessions: number;
  messages: number;
  tokens: { input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number };
}

function agenttab(...args: string[]) {
  return agenttabWith({ CLAUDE_CONFIG_DIR: fixtures }, ...args);
}

function agenttabWith(env: Record<string, string>, ...args: string[]) {
  const stdout = execFileSync(process.execPath, [cli, "--json", "--since", "all", ...args], {
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
  return JSON.parse(stdout) as {
    rows: (Row & { pr?: { number: number; title: string } | null })[];
    total: Row;
    unpricedModels: { model: string; messages: number }[];
    stats: { duplicateRows: number; malformedLines: number };
  };
}

const row = (rows: Row[], key: string) => rows.find((r) => r.key === key)!;

test("a message split across several log rows is counted once", () => {
  const opus = row(agenttab("--by", "model").rows, "claude-opus-4-6");
  assert.equal(opus.messages, 1);
  assert.equal(opus.tokens.output, 1000);
  assert.equal(agenttab().stats.duplicateRows, 2);
});

test("subagent transcripts count toward their parent session", () => {
  const acme = row(agenttab().rows, "acme");
  assert.equal(acme.sessions, 1);
  assert.equal(row(agenttab("--by", "model").rows, "claude-haiku-4-5").tokens.output, 2000);
});

test("worktree paths that no longer exist group under their repo", () => {
  assert.deepEqual(agenttab().rows.map((r) => r.key).sort(), ["acme", "widget"]);
});

test("an unknown model costs nothing and is reported as unpriced", () => {
  const report = agenttab("--by", "model");
  assert.equal(row(report.rows, "claude-mystery-9").costUsd, 0);
  assert.deepEqual(report.unpricedModels, [{ model: "claude-mystery-9", messages: 1 }]);
});

test("cache writes without a 5m/1h breakdown are priced as 5m, at Opus 5.5's fast-mode price", () => {
  const opus = row(agenttab("--repo", "acme", "--by", "model").rows, "claude-opus-5-5");
  assert.equal(opus.tokens.cacheWrite5m, 1_000_000);
  assert.equal(opus.costUsd, 8 * 1.25);
});

test("a malformed line is skipped and counted", () => {
  const report = agenttab();
  assert.equal(report.stats.malformedLines, 1);
  assert.equal(report.total.messages, 5);
});

test("--repo narrows the report to one repo", () => {
  const report = agenttab("--repo", "widget");
  assert.deepEqual(report.rows.map((r) => r.key), ["widget"]);
  assert.equal(report.total.costUsd, (1000 * 4 + 1000 * 20) / 1e6);
});

test("--since drops events before the window", () => {
  assert.deepEqual(agenttab("--since", "2026-11-03").rows.map((r) => r.key), ["widget"]);
});

test("--prs labels each branch with its pull request from gh, asked in the repo's main checkout", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agenttab-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "acme");
  execFileSync("git", ["init", "-q", repo]);

  const transcript = join(dir, "claude", "projects", "acme");
  mkdirSync(transcript, { recursive: true });
  const row = {
    type: "assistant",
    timestamp: "2026-11-02T10:00:00Z",
    sessionId: "s1",
    cwd: repo,
    gitBranch: "feat-x",
    requestId: "req_1",
    message: { id: "msg_1", model: "claude-opus-4-6", usage: { input_tokens: 1, output_tokens: 1 } },
  };
  writeFileSync(join(transcript, "s1.jsonl"), `${JSON.stringify(row)}\n`);

  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh\npwd > "${dir}/gh-cwd"\necho "$@" > "${dir}/gh-args"\necho '[{"number":42,"title":"Add login","url":"https://example.com/42"}]'\n`,
  );
  chmodSync(join(bin, "gh"), 0o755);

  const report = agenttabWith(
    { CLAUDE_CONFIG_DIR: join(dir, "claude"), PATH: `${bin}${delimiter}${process.env.PATH}` },
    "--prs",
  );
  assert.deepEqual(
    report.rows.map((r) => [r.key, r.pr?.number, r.pr?.title]),
    [["acme:feat-x", 42, "Add login"]],
  );
  assert.match(readFileSync(join(dir, "gh-args"), "utf8"), /--state all --head feat-x/);
  assert.equal(readFileSync(join(dir, "gh-cwd"), "utf8").trim(), repo);
});

test("agenttab prices prints the table with its source and the day it was checked", () => {
  const text = execFileSync(process.execPath, [cli, "prices"], { encoding: "utf8" });
  assert.match(text, /Source: https:\/\/platform\.claude\.com\/docs\/en\/about-claude\/pricing \(checked \d{4}-\d{2}-\d{2}\)/);
  assert.match(text, /^claude-opus-5-5 +\$4 +\$5 +\$8 +\$0\.20 +\$20 +\$8 \/ \$40/m);
  const json = JSON.parse(execFileSync(process.execPath, [cli, "prices", "--json"], { encoding: "utf8" }));
  assert.ok(json.models.some((m: { id: string }) => m.id === "claude-mythos-5-2"));
});
