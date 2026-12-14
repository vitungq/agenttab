import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRepoResolver, repoFromPath, repoFromRemote } from "../src/repo.ts";

test("a deleted worktree path still names its repo", () => {
  assert.equal(repoFromPath("/Users/me/code/acme/.claude/worktrees/feat-x"), "acme");
  assert.equal(repoFromPath("/Users/me/code/acme/.claude/worktrees/feat-x/packages/web"), "acme");
  assert.equal(repoFromPath("/Users/me/conductor/workspaces/widget/tokyo"), "widget");
  assert.equal(repoFromPath("/Users/me/conductor/workspaces/widget/tokyo/web"), "widget");
  assert.equal(repoFromPath("/Users/me/code/plain"), "plain");
  assert.equal(repoFromPath("C:\\Users\\me\\code\\acme\\.claude\\worktrees\\feat-x\\web"), "acme");
  assert.equal(repoFromPath("C:\\Users\\me\\conductor\\workspaces\\widget\\tokyo"), "widget");
  assert.equal(repoFromPath("D:\\src\\plain\\"), "plain");
});

test("a live git worktree collapses into its main repo", (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "agenttab-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = join(dir, "acme");
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "ignore" });
  git("init", "-q", main);
  git("-C", main, "commit", "-q", "--allow-empty", "-m", "init");
  git("-C", main, "worktree", "add", "-q", join(dir, "elsewhere", "feat-x"));

  const resolve = createRepoResolver();
  assert.deepEqual(resolve(join(dir, "elsewhere", "feat-x")), { name: "acme", root: main });
  assert.deepEqual(resolve(main), { name: "acme", root: main });
  assert.equal(resolve(dir), null);
});

test("a repo is named by its origin remote", () => {
  assert.equal(repoFromRemote("git@github.com:acme/widget.git\n"), "widget");
  assert.equal(repoFromRemote("https://github.com/acme/widget"), "widget");
  assert.equal(repoFromRemote("ssh://git@host:22/acme/widget.git"), "widget");
});
