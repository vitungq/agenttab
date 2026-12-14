import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "./pipeline.ts";
import { defaultBranch, editPullRequestBody, GhMissing, viewPullRequest, type PullRequestBody } from "./prs.ts";
import { buildReceipt, receiptLine, renderSection, upsertSection, type Receipt, type ReceiptMode } from "./receipt.ts";
import { createRepoResolver, gitCommonDir } from "./repo.ts";
import { SOURCES } from "./sources/index.ts";

export type PrMode = ReceiptMode | "off";

const MODES: readonly PrMode[] = ["cost", "tokens", "off"];
const isPrMode = (value: string): value is PrMode => (MODES as readonly string[]).includes(value);

export interface PostOptions {
  cwd: string;
  /** The PR to update. Without it, the PR of `branch`, or of the current branch. */
  number: number | undefined;
  /** Whose usage the receipt counts. Defaults to the PR's head; given explicitly, the default-branch guard is off. */
  branch: string | undefined;
  /** Build the section without editing; needs no PR and no gh. */
  dryRun: boolean;
  env: NodeJS.ProcessEnv;
  version: string;
}

export type Outcome =
  | { kind: "off" }
  | { kind: "bad-mode"; value: string }
  | { kind: "no-repo" }
  | { kind: "no-branch" }
  | { kind: "no-gh" }
  | { kind: "no-pr"; what: string }
  | { kind: "default-branch"; pr: PullRequestBody }
  | { kind: "closed"; pr: PullRequestBody }
  | { kind: "no-usage"; repo: string; branch: string }
  | { kind: "preview"; section: string; pr: PullRequestBody | null }
  | { kind: "unchanged"; pr: PullRequestBody; receipt: Receipt }
  | { kind: "updated"; pr: PullRequestBody; receipt: Receipt; firstInRepo: boolean };

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

/** True once per repo: the first receipt there, while no mode has been chosen, gets the how-to-change line. */
function claimFirstReceipt(cwd: string): boolean {
  const dir = gitCommonDir(cwd);
  if (!dir) return false;
  const marker = join(dir, "agenttab-receipt");
  if (existsSync(marker)) return false;
  try {
    writeFileSync(marker, "agenttab posted a PR receipt from this repo; this file stops the first-receipt tip.\n");
    return true;
  } catch {
    return false;
  }
}

export function postReceipt(options: PostOptions): Outcome {
  const { cwd, number, branch: explicitBranch, dryRun } = options;
  const configured = (options.env.AGENTTAB_PR || git(cwd, ["config", "--get", "agenttab.pr"]))?.toLowerCase() || undefined;
  const mode = configured ?? "cost";
  if (!isPrMode(mode)) return { kind: "bad-mode", value: mode };
  if (mode === "off") return { kind: "off" };

  const repo = createRepoResolver()(cwd);
  if (repo === null) return { kind: "no-repo" };
  const known = explicitBranch ?? (number === undefined ? git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]) : undefined);
  if (number === undefined && !known) return { kind: "no-branch" };

  let pr: PullRequestBody | null;
  try {
    // Without a number or --branch, gh finds the current branch's PR itself, following its upstream and forks.
    pr = viewPullRequest(cwd, number !== undefined ? String(number) : explicitBranch);
  } catch (error) {
    if (!(error instanceof GhMissing)) throw error;
    if (!dryRun) return { kind: "no-gh" };
    pr = null;
  }
  if (pr === null && !dryRun) return { kind: "no-pr", what: number !== undefined ? `#${number}` : known! };

  const branch = known ?? pr?.headRefName;
  if (!branch) return { kind: "no-gh" };
  // A push to a branch whose PR is merged or closed leaves that PR alone; naming its number updates it anyway.
  if (pr !== null && number === undefined && (pr.state === "MERGED" || pr.state === "CLOSED")) return { kind: "closed", pr };
  if (pr !== null && explicitBranch === undefined && pr.headRefName === defaultBranch(cwd)) return { kind: "default-branch", pr };

  const events = load(Object.values(SOURCES), null, repo.name, branch).events;
  if (events.length === 0) return { kind: "no-usage", repo: repo.name, branch };

  const receipt = buildReceipt(events, mode, options.version);
  const section = renderSection(receipt);
  if (dryRun || pr === null) return { kind: "preview", section, pr };

  // Reading the logs can take seconds, so read the body again: an edit made meanwhile is kept, not overwritten.
  const current = viewPullRequest(cwd, String(pr.number)) ?? pr;
  const body = upsertSection(current.body, section);
  if (body === current.body) return { kind: "unchanged", pr: current, receipt };
  editPullRequestBody(cwd, pr.number, body);
  return { kind: "updated", pr, receipt, firstInRepo: configured === undefined && claimFirstReceipt(cwd) };
}

export const MODE_TIP =
  "Receipts show dollar amounts. To hide them (say, for client work): git config agenttab.pr tokens. To stop receipts: git config agenttab.pr off. Add --global for every repo.";

/** The line `agenttab pr` prints, and whether it is an error. Previews print their section instead. */
export function describe(outcome: Outcome): { text: string; error?: true } {
  switch (outcome.kind) {
    case "off":
      return { text: "PR receipts are off here (agenttab.pr is off)." };
    case "bad-mode":
      return { text: `agenttab.pr takes cost, tokens or off (got "${outcome.value}").`, error: true };
    case "no-repo":
      return { text: "Not in a git repository, so there is no PR to put a receipt on.", error: true };
    case "no-branch":
      return { text: "HEAD is detached. Check out the PR's branch, or pass a PR number or --branch." };
    case "no-gh":
      return { text: "agenttab pr finds pull requests with the GitHub CLI. Install gh from https://cli.github.com." };
    case "no-pr":
      return { text: `No pull request found for ${outcome.what}.` };
    case "default-branch":
      return { text: `#${outcome.pr.number} comes from ${outcome.pr.headRefName}, the default branch, so its usage isn't one PR's. Skipped.` };
    case "closed":
      return { text: `#${outcome.pr.number} is ${outcome.pr.state!.toLowerCase()}, so its receipt was left alone. To update it anyway: agenttab pr ${outcome.pr.number}` };
    case "no-usage":
      return { text: `No Claude Code usage on ${outcome.branch} in ${outcome.repo}, so no receipt.` };
    case "preview":
      return { text: outcome.section };
    case "unchanged":
      return { text: `The receipt on #${outcome.pr.number} is up to date: ${receiptLine(outcome.receipt)}\n${outcome.pr.url}` };
    case "updated": {
      const text = `Put the receipt on #${outcome.pr.number}: ${receiptLine(outcome.receipt)}\n${outcome.pr.url}`;
      return { text: outcome.firstInRepo ? `${text}\n${MODE_TIP}` : text };
    }
  }
}

const PUBLISH = [/^git\s+(?:-[Cc]\s+\S+\s+)*push(?:\s|$)/, /^gh\s+pr\s+create(?:\s|$)/];

/** Whether a shell command runs `git push` or `gh pr create`, alone or in a chain like `git commit ... && git push`. */
export function isPublishCommand(command: string): boolean {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim().replace(/^(?:\w+=\S*\s+)+/, ""))
    .some((part) => PUBLISH.some((pattern) => pattern.test(part)));
}

/** Older than any hook run can be: Claude Code stops a hook after 60 seconds. */
const STALE_LOCK_MS = 10 * 60_000;

function isStale(lock: string): boolean {
  try {
    if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) return true;
    const pid = Number(readFileSync(lock, "utf8"));
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

function tryLock(lock: string): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !isStale(lock)) return false;
      rmSync(lock, { force: true });
    }
  }
  return false;
}

/**
 * Runs `refresh` for one key at a time across processes. A caller that finds a run in progress marks it
 * pending and returns at once; the running caller refreshes again before letting go, so the last push
 * always lands and concurrent pushes never scan the logs side by side. A lock left by a killed run is
 * recognized by its dead pid or its age and taken over.
 */
export function coalesce(dir: string, key: string, refresh: () => string): string {
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, `${key}.lock`);
  const pending = join(dir, `${key}.pending`);
  let out = "";
  for (let hold = 0; hold < 3; hold++) {
    if (!tryLock(lock)) {
      writeFileSync(pending, "");
      return out;
    }
    try {
      for (let round = 0; round < 3; round++) {
        rmSync(pending, { force: true });
        const printed = refresh();
        out ||= printed;
        if (!existsSync(pending)) break;
      }
    } finally {
      rmSync(lock, { force: true });
    }
    // A push that arrived between the last check and the release left a mark: take the lock back for it.
    if (!existsSync(pending)) break;
  }
  return out;
}

/**
 * The Claude Code PostToolUse hook: after a Bash call that pushes or opens a PR, refresh the branch's
 * receipt, one refresh per repo and branch at a time. Returns what to print, which is nothing except a
 * one-time tip. Never throws.
 */
export function hook(stdin: string, env: NodeJS.ProcessEnv, version: string): string {
  try {
    const input = JSON.parse(stdin) as { tool_name?: unknown; tool_input?: { command?: unknown }; cwd?: unknown };
    const command = input.tool_input?.command;
    if (input.tool_name !== "Bash" || typeof command !== "string" || !isPublishCommand(command)) return "";
    const cwd = typeof input.cwd === "string" ? input.cwd : process.cwd();
    const refresh = () => {
      const outcome = postReceipt({ cwd, number: undefined, branch: undefined, dryRun: false, env, version });
      if (outcome.kind !== "updated" || !outcome.firstInRepo) return "";
      return `${JSON.stringify({ systemMessage: `agenttab put a receipt on PR #${outcome.pr.number}. ${MODE_TIP}` })}\n`;
    };
    const dir = gitCommonDir(cwd);
    const branch = dir ? git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]) : null;
    if (!dir || !branch) return refresh();
    return coalesce(join(dir, "agenttab"), createHash("sha1").update(branch).digest("hex").slice(0, 16), refresh);
  } catch {
    return "";
  }
}
