import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const hookScript = fileURLToPath(new URL("../hooks/receipt.sh", import.meta.url));

/** A transcript row for one API message. */
function message(fields: { id: string; ts: string; cwd: string; branch: string; model?: string; input?: number; output?: number }) {
  return {
    type: "assistant",
    timestamp: fields.ts,
    sessionId: "session-1",
    cwd: fields.cwd,
    gitBranch: fields.branch,
    requestId: `req_${fields.id}`,
    message: {
      id: fields.id,
      model: fields.model ?? "claude-opus-4-6",
      usage: { input_tokens: fields.input ?? 1000, output_tokens: fields.output ?? 1000 },
    },
  };
}

const FAKE_GH = `#!/bin/sh
echo "$*" >> "$FAKE_GH/log"
case "$1 $2" in
  "pr view")
    if [ -f "$FAKE_GH/view-fails" ]; then cat "$FAKE_GH/view-fails" >&2; exit 4; fi
    if [ -f "$FAKE_GH/viewed" ] && [ -f "$FAKE_GH/pr-next.json" ]; then cat "$FAKE_GH/pr-next.json"; exit 0; fi
    touch "$FAKE_GH/viewed"
    if [ -f "$FAKE_GH/pr.json" ]; then cat "$FAKE_GH/pr.json"; else echo 'no pull requests found for branch "feat-x"' >&2; exit 1; fi ;;
  "pr edit")
    cat > "$FAKE_GH/edited"
    if [ -f "$FAKE_GH/edit-fails" ]; then echo "HTTP 502" >&2; exit 1; fi ;;
  "repo view") echo main ;;
  "pr list") cat "$FAKE_GH/merged.json" ;;
esac
`;

export interface Sandbox {
  dir: string;
  /** A git repo named acme-web, on branch feat-x. */
  repo: string;
  env: NodeJS.ProcessEnv;
  /** Makes `gh pr view` return this PR; null makes it report that there is none. */
  setPr(pr: { number: number; body: string; headRefName: string; state?: string } | null): void;
  /** Makes every `gh pr view` after the first return this PR, as if someone edited it meanwhile. */
  setPrLater(pr: { number: number; body: string; headRefName: string }): void;
  /** Makes `gh pr view` fail with this message on stderr. */
  failViews(stderr: string): void;
  setMerged(prs: unknown[]): void;
  failEdits(): void;
  /** Each gh invocation's arguments, in order. */
  ghCalls(): string[];
  /** The body the last `gh pr edit` read from stdin, or null if it never ran. */
  editedBody(): string | null;
  git(...args: string[]): void;
  run(...args: string[]): { status: number | null; stdout: string; stderr: string };
  /** Runs the plugin's hook script on a PostToolUse payload, against src/ rather than dist/. */
  hook(stdin: string): { status: number | null; stdout: string; stderr: string };
}

/** Usage on acme-web's feat-x: two Opus 4.6 messages five minutes apart, $0.03 each. Plus usage that must not count. */
export function sandbox(t: TestContext): Sandbox {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agenttab-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "acme-web");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-C", repo, ...args], { stdio: "ignore" });
  mkdirSync(repo);
  git("init", "-q", "-b", "feat-x");

  const projects = join(dir, "claude", "projects", "acme-web");
  mkdirSync(projects, { recursive: true });
  const rows = [
    message({ id: "m1", ts: "2026-11-02T10:00:00Z", cwd: repo, branch: "feat-x" }),
    message({ id: "m2", ts: "2026-11-02T10:05:00Z", cwd: repo, branch: "feat-x" }),
    message({ id: "m3", ts: "2026-11-02T11:00:00Z", cwd: repo, branch: "main", output: 50_000 }),
    message({ id: "m4", ts: "2026-11-02T12:00:00Z", cwd: repo, branch: "fix/typo", model: "claude-haiku-4-5", output: 2000 }),
    message({ id: "m5", ts: "2026-11-02T13:00:00Z", cwd: "/nonexistent-agenttab/billing", branch: "feat-x", output: 90_000 }),
  ];
  writeFileSync(join(projects, "s1.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");

  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);

  const plugin = join(dir, "plugin");
  mkdirSync(join(plugin, "hooks"), { recursive: true });
  mkdirSync(join(plugin, "dist"));
  copyFileSync(hookScript, join(plugin, "hooks", "receipt.sh"));
  writeFileSync(join(plugin, "dist", "cli.js"), `import ${JSON.stringify(pathToFileURL(cli).href)};\n`);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CLAUDE_CONFIG_DIR: join(dir, "claude"),
    FAKE_GH: dir,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  delete env.AGENTTAB_PR;

  const result = (r: ReturnType<typeof spawnSync>) => ({ status: r.status, stdout: String(r.stdout), stderr: String(r.stderr) });
  return {
    dir,
    repo,
    env,
    setPr: (pr) => {
      const path = join(dir, "pr.json");
      if (pr === null) rmSync(path, { force: true });
      else writeFileSync(path, JSON.stringify({ ...pr, url: `https://github.com/acme/acme-web/pull/${pr.number}` }));
    },
    setPrLater: (pr) => writeFileSync(join(dir, "pr-next.json"), JSON.stringify({ ...pr, url: `https://github.com/acme/acme-web/pull/${pr.number}` })),
    failViews: (stderr) => writeFileSync(join(dir, "view-fails"), `${stderr}\n`),
    setMerged: (prs) => writeFileSync(join(dir, "merged.json"), JSON.stringify(prs)),
    failEdits: () => writeFileSync(join(dir, "edit-fails"), ""),
    ghCalls: () => (existsSync(join(dir, "log")) ? readFileSync(join(dir, "log"), "utf8").trimEnd().split("\n") : []),
    editedBody: () => (existsSync(join(dir, "edited")) ? readFileSync(join(dir, "edited"), "utf8") : null),
    git,
    run: (...args) => result(spawnSync(process.execPath, [cli, ...args], { cwd: repo, env, encoding: "utf8" })),
    hook: (stdin) => result(spawnSync("sh", [join(plugin, "hooks", "receipt.sh")], { cwd: dir, env, input: stdin, encoding: "utf8" })),
  };
}
