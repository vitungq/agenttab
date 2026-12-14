import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { coalesce, isPublishCommand } from "../src/pr-command.ts";
import { END, parseReceipt, START } from "../src/receipt.ts";
import { sandbox } from "./sandbox.ts";

// feat-x in the sandbox: two Opus 4.6 messages, 1,000 input and 1,000 output tokens each, five minutes apart.
const FEAT_X_LINE = "**Agent tab:** $0.06 · 2 messages · 4k tokens · Opus 4.6 · 0% cache hits · 5m active";
const TIP = /git config agenttab\.pr tokens.*git config agenttab\.pr off/;

const sectionOf = (body: string) => body.slice(body.indexOf(START), body.indexOf(END) + END.length);

test("agenttab pr puts the receipt in the PR body with gh pr edit --body-file, after the existing text", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.\n", headRefName: "feat-x" });
  const { status, stdout } = box.run("pr");
  assert.equal(status, 0);
  assert.deepEqual(box.ghCalls(), [
    "pr view --json number,url,body,headRefName,state",
    "repo view --json defaultBranchRef --jq .defaultBranchRef.name",
    "pr view 7 --json number,url,body,headRefName,state",
    "pr edit 7 --body-file -",
  ]);
  const body = box.editedBody()!;
  assert.ok(body.startsWith(`Adds login.\n\n${START}\n${FEAT_X_LINE}\n`));
  assert.ok(body.endsWith(END));
  assert.equal(parseReceipt(body)?.messages, 2);
  assert.match(stdout, /^Put the receipt on #7: \$0\.06 · 2 messages/);
  assert.match(stdout, /https:\/\/github\.com\/acme\/acme-web\/pull\/7/);
  assert.match(stdout, TIP);
});

test("a second run with the same usage leaves the PR alone, and the tip shows once per repo", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  box.run("pr");
  const first = box.editedBody()!;

  box.setPr({ number: 7, body: first, headRefName: "feat-x" });
  const again = box.run("pr");
  assert.equal(again.status, 0);
  assert.equal(box.ghCalls().filter((call) => call.startsWith("pr edit")).length, 1);
  assert.match(again.stdout, /^The receipt on #7 is up to date/);

  box.setPr({ number: 9, body: "Another PR.", headRefName: "feat-x" });
  const other = box.run("pr");
  assert.match(other.stdout, /^Put the receipt on #9/);
  assert.doesNotMatch(other.stdout, TIP);
});

test("git config agenttab.pr tokens keeps dollar amounts off the PR", (t) => {
  const box = sandbox(t);
  box.git("config", "agenttab.pr", "tokens");
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  const { stdout } = box.run("pr");
  const section = sectionOf(box.editedBody()!);
  assert.doesNotMatch(section, /\$/);
  assert.match(section, /\*\*Agent tab:\*\* 2 messages · 4k tokens/);
  assert.equal(parseReceipt(section)?.mode, "tokens");
  assert.doesNotMatch(stdout, TIP);
});

test("AGENTTAB_PR=off wins over git config, and gh is never asked", (t) => {
  const box = sandbox(t);
  box.git("config", "agenttab.pr", "cost");
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  box.env.AGENTTAB_PR = "off";
  const { status, stdout } = box.run("pr");
  assert.deepEqual([status, stdout], [0, "PR receipts are off here (agenttab.pr is off).\n"]);
  assert.deepEqual(box.ghCalls(), []);
});

test("an unknown agenttab.pr value is an error, not a guess", (t) => {
  const box = sandbox(t);
  box.git("config", "agenttab.pr", "false");
  const { status, stderr } = box.run("pr");
  assert.equal(status, 1);
  assert.match(stderr, /agenttab\.pr takes cost, tokens or off \(got "false"\)/);
  assert.deepEqual(box.ghCalls(), []);
});

test("no PR, no usage, or a PR from the default branch: exit 0 with one line and no edit", (t) => {
  const box = sandbox(t);
  box.setPr(null);
  const none = box.run("pr");
  assert.deepEqual([none.status, none.stdout], [0, "No pull request found for feat-x.\n"]);

  box.git("checkout", "-q", "-b", "empty-branch");
  box.setPr({ number: 7, body: "", headRefName: "empty-branch" });
  const idle = box.run("pr");
  assert.deepEqual([idle.status, idle.stdout], [0, "No Claude Code usage on empty-branch in acme-web, so no receipt.\n"]);

  box.git("checkout", "-q", "-b", "main");
  box.setPr({ number: 8, body: "", headRefName: "main" });
  const fromMain = box.run("pr");
  assert.equal(fromMain.status, 0);
  assert.match(fromMain.stdout, /^#8 comes from main, the default branch/);

  assert.equal(box.editedBody(), null);
});

test("without gh, agenttab pr says so in one line and exits 0", (t) => {
  const box = sandbox(t);
  const bin = join(box.dir, "git-only");
  mkdirSync(bin);
  symlinkSync(execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim(), join(bin, "git"));
  box.env.PATH = bin;
  const { status, stdout } = box.run("pr");
  assert.equal(status, 0);
  assert.match(stdout, /^agenttab pr finds pull requests with the GitHub CLI/);
});

test("--dry-run prints the section and leaves the PR alone", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  const { status, stdout, stderr } = box.run("pr", "--dry-run");
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(`${START}\n${FEAT_X_LINE}\n`));
  assert.match(stderr, /Dry run: this would go on #7/);
  assert.equal(box.editedBody(), null);
});

test("a PR number with --branch puts that branch's usage on that PR", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Docs.", headRefName: "docs/readme" });
  const { status } = box.run("pr", "7", "--branch", "fix/typo");
  assert.equal(status, 0);
  assert.deepEqual(box.ghCalls(), [
    "pr view 7 --json number,url,body,headRefName,state",
    "pr view 7 --json number,url,body,headRefName,state",
    "pr edit 7 --body-file -",
  ]);
  const receipt = parseReceipt(box.editedBody()!);
  assert.deepEqual(receipt?.models.map((m) => m.model), ["claude-haiku-4-5"]);
});

test("a failing gh edit is an error from the CLI", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  box.failEdits();
  const { status, stderr } = box.run("pr");
  assert.equal(status, 1);
  assert.match(stderr, /gh pr edit failed: HTTP 502/);
});

test("the hook runs on git push and gh pr create, alone or chained, and on nothing else", () => {
  for (const command of [
    "git push",
    "git push -u origin feat-x",
    "git add -A && git commit -m 'wip' && git push",
    "git -C web push origin HEAD",
    "GIT_SSH_COMMAND=ssh git push",
    "gh pr create --fill",
    "cd web && gh pr create --title x --body y",
  ]) {
    assert.ok(isPublishCommand(command), command);
  }
  for (const command of [
    "git status",
    "git pull --rebase",
    "git commit -m 'push the button'",
    "echo push",
    "gh pr view 7",
    "gh pr list --state all",
    "npm run create",
    "git pushx",
  ]) {
    assert.ok(!isPublishCommand(command), command);
  }
});

const bash = (command: string, cwd: string) => JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, cwd });

test("the plugin hook refreshes the receipt after a push and prints only a one-time tip as hook JSON", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  const pushed = box.hook(bash("git add -A && git commit -m wip && git push", box.repo));
  assert.equal(pushed.status, 0);
  assert.equal(pushed.stderr, "");
  assert.match(JSON.parse(pushed.stdout).systemMessage, TIP);
  assert.match(box.editedBody()!, new RegExp(FEAT_X_LINE.replace(/[.*$|()]/g, "\\$&")));

  box.setPr({ number: 7, body: "Rewritten by hand.", headRefName: "feat-x" });
  const again = box.hook(bash("gh pr create --fill", box.repo));
  assert.deepEqual([again.status, again.stdout, again.stderr], [0, "", ""]);
  assert.ok(box.editedBody()!.startsWith("Rewritten by hand.\n\n"));
});

test("the plugin hook ignores other commands without asking gh", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  for (const command of ["git status", "npm test", "git commit -m 'push it'"]) {
    const result = box.hook(bash(command, box.repo));
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""], command);
  }
  assert.deepEqual(box.ghCalls(), []);
});

test("the plugin hook exits 0 silently when anything fails", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  box.failEdits();
  for (const stdin of [bash("git push", box.repo), "not json at all, but git push", bash("git push", join(box.dir, "nowhere")), ""]) {
    const result = box.hook(stdin);
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""], stdin);
  }
  box.env.AGENTTAB_PR = "off";
  const calls = box.ghCalls().length;
  assert.deepEqual(box.hook(bash("git push", box.repo)).stdout, "");
  assert.equal(box.ghCalls().length, calls);
});

test("the plugin hook stays silent when node is missing", (t) => {
  const box = sandbox(t);
  const bin = join(box.dir, "no-node");
  mkdirSync(bin);
  writeFileSync(join(bin, "node"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(bin, "node"), 0o755);
  box.env.PATH = `${bin}:/usr/bin:/bin`;
  const result = box.hook(bash("git push", box.repo));
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
});

test("an edit made to the PR while agenttab read the logs is kept, not overwritten", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  box.setPrLater({ number: 7, body: "Adds login.\n\nEdited meanwhile.", headRefName: "feat-x" });
  assert.equal(box.run("pr").status, 0);
  assert.ok(box.editedBody()!.startsWith(`Adds login.\n\nEdited meanwhile.\n\n${START}\n`));
});

test("a merged or closed PR is left alone after a push, and updated when named by number", (t) => {
  const box = sandbox(t);
  for (const state of ["MERGED", "CLOSED"]) {
    box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x", state });
    const result = box.run("pr");
    assert.equal(result.status, 0);
    assert.match(result.stdout, new RegExp(`^#7 is ${state.toLowerCase()}, so its receipt was left alone`));
    assert.deepEqual(box.hook(bash("git push", box.repo)).stdout, "");
  }
  assert.equal(box.editedBody(), null);
  assert.equal(box.run("pr", "7").status, 0);
  assert.notEqual(box.editedBody(), null);
});

test("gh failing (not logged in, rate limited, offline) is one error line from the CLI and silence from the hook", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  for (const stderr of [
    "To get started with GitHub CLI, please run:  gh auth login",
    "GraphQL: API rate limit exceeded for user ID 1.",
    "error connecting to api.github.com",
  ]) {
    box.failViews(stderr);
    const cli = box.run("pr");
    assert.equal(cli.status, 1);
    assert.equal(cli.stderr, `agenttab: gh pr view failed: ${stderr}\n`);
    const hooked = box.hook(bash("git push", box.repo));
    assert.deepEqual([hooked.status, hooked.stdout, hooked.stderr], [0, "", ""]);
  }
  assert.equal(box.editedBody(), null);
});

test("the hook stays silent on a detached HEAD and never asks gh", (t) => {
  const box = sandbox(t);
  box.setPr({ number: 7, body: "Adds login.", headRefName: "feat-x" });
  box.git("commit", "-q", "--allow-empty", "-m", "init");
  box.git("checkout", "-q", "--detach");
  const result = box.hook(bash("git push origin HEAD:feat-x", box.repo));
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, "", ""]);
  assert.deepEqual(box.ghCalls(), []);
});

test("a hook that finds a refresh running exits at once, and the running one refreshes again for it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agenttab-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let refreshes = 0;
  const out = coalesce(dir, "k", () => {
    refreshes++;
    // A second push lands mid-refresh: it must return without refreshing itself.
    if (refreshes === 1) assert.equal(coalesce(dir, "k", () => assert.fail("ran beside the first")), "");
    return refreshes === 1 ? "tip" : "";
  });
  assert.deepEqual([out, refreshes], ["tip", 2]);
  assert.deepEqual(readdirSync(dir), []);
});

test("a lock left by a killed hook is taken over", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agenttab-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;
  writeFileSync(join(dir, "k.lock"), dead);
  let refreshes = 0;
  coalesce(dir, "k", () => String(++refreshes));
  assert.equal(refreshes, 1);
});
