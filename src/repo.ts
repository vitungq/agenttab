import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface RepoRef {
  name: string;
  /** Main checkout directory; null when only the path heuristic could name the repo. */
  root: string | null;
}

const lastSegment = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? "";

/** Worktree layouts whose repo name can be read off a path that no longer exists. */
const WORKTREE_LAYOUTS: ReadonlyArray<(cwd: string) => string | undefined> = [
  (cwd) => /[\\/]conductor[\\/]workspaces[\\/]([^\\/]+)[\\/][^\\/]+/.exec(cwd)?.[1],
  (cwd) => {
    const parent = /^(.*)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+/.exec(cwd)?.[1];
    return parent === undefined ? undefined : lastSegment(parent);
  },
];

export function repoFromPath(cwd: string): string | null {
  for (const layout of WORKTREE_LAYOUTS) {
    const name = layout(cwd);
    if (name) return name;
  }
  return lastSegment(cwd) || null;
}

/** null: git says cwd is not in a repo. undefined: git could not answer (missing, timed out). */
export function gitCommonDir(cwd: string): string | null | undefined {
  try {
    const out = execFileSync("git", ["-C", cwd, "rev-parse", "--git-common-dir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    });
    return resolve(cwd, out.trim());
  } catch (error) {
    return typeof (error as { status?: unknown }).status === "number" ? null : undefined;
  }
}

/** "git@github.com:acme/widget.git" or "https://host/acme/widget" -> "widget". */
export function repoFromRemote(url: string): string | null {
  return lastSegment(url.trim().replace(/\.git$/, "").replace(/:/g, "/")) || null;
}

function originName(root: string): string | null {
  try {
    const url = execFileSync("git", ["-C", root, "remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    });
    return repoFromRemote(url);
  } catch {
    return null;
  }
}

function fromPath(cwd: string): RepoRef | null {
  const name = repoFromPath(cwd);
  return name === null ? null : { name, root: null };
}

function resolveUncached(cwd: string): RepoRef | null {
  if (!cwd) return null;
  if (!existsSync(cwd)) return fromPath(cwd);
  const commonDir = gitCommonDir(cwd);
  if (commonDir === undefined) return fromPath(cwd);
  if (commonDir === null) return null;
  const root = lastSegment(commonDir) === ".git" ? dirname(commonDir) : commonDir;
  // Name by origin so clones of one repo merge and a clone in an oddly named folder still reads right.
  return { name: originName(root) ?? lastSegment(root).replace(/\.git$/, ""), root };
}

/** Worktrees collapse into their main repo via git's common dir. One git call per distinct cwd. */
export function createRepoResolver(): (cwd: string) => RepoRef | null {
  const cache = new Map<string, RepoRef | null>();
  return (cwd) => {
    let ref = cache.get(cwd);
    if (ref === undefined) {
      ref = resolveUncached(cwd);
      cache.set(cwd, ref);
    }
    return ref;
  };
}
