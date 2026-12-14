#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildCardData, periodPhrase, previousStart, shareText, shareUrl } from "./card.ts";
import { copyPng, findBrowser, isFile, rasterize } from "./card-png.ts";
import { isTheme, renderCardSvg, type Theme } from "./card-svg.ts";
import { load } from "./pipeline.ts";
import { describe, hook, postReceipt } from "./pr-command.ts";
import { findPullRequests, listMergedPullRequests, MERGED_LIMIT, type BranchRef, type PullRequest } from "./prs.ts";
import { PRICE_SOURCE, PRICES } from "./prices.ts";
import { renderJson, renderPrices, renderTable } from "./render.ts";
import { buildReport, DIMENSIONS, type GroupBy } from "./report.ts";
import { createRepoResolver } from "./repo.ts";
import { claudeConfigDir } from "./sources/claude-code.ts";
import { SOURCES } from "./sources/index.ts";
import { renderTeam, teamStats } from "./team.ts";

const USAGE = `Usage: agenttab pr [<number>] [--branch <name>] [--dry-run]
       agenttab team [--since 30d] [--repo owner/name]
       agenttab [options]
       agenttab card [card options]
       agenttab prices [--json]

An itemized receipt of what your coding agent spent, on every pull request.

agenttab pr puts the receipt for the current branch's Claude Code usage in its PR's description,
replacing the one already there. Uses gh.
  <number>         Update this PR instead of the current branch's
  --branch <name>  Count this branch's usage (default: the PR's head branch)
  --dry-run        Print the receipt without touching the PR
Receipts follow git config agenttab.pr (or AGENTTAB_PR): cost (default), tokens (no dollar
amounts) or off.

agenttab team sums the receipts on merged PRs: cost per PR, by author, and receipt coverage.
  --since <when>   30d (default), 7d, a date like 2026-12-01, or all
  --repo <o/name>  Another GitHub repo than the current one

agenttab with no command reports spend from local logs.

Options:
  --by <dim>       Group by repo (default), branch, model, day or session
  --since <when>   7d (default), 30d, a date like 2026-12-01, or all
  --repo <name>    Only count this repo
  --prs            Show each branch's pull request (uses gh; implies --by branch)
  --json           Machine-readable output
  --verbose        Report files read, duplicates and malformed lines on stderr
  -h, --help       Show this help
  -v, --version    Show the version

agenttab card writes your spend as a 1200x630 SVG and a 2x PNG to post, plus a ready-to-post line.
The PNG needs Chrome, Edge, Brave or Chromium; set AGENTTAB_BROWSER to use another.

Card options:
  --since <when>   7d (default), 30d or a date like 2026-12-01
  --repo <name>    Only count this repo
  --theme <name>   dark (default) or light
  --show-repos     Name your top repos on the card (it shows only a count by default)
  --out <path>     Where to write the SVG (default ./agenttab-card-<date>.svg); the PNG goes next to it
  --svg-only       Skip the PNG
  --copy           Also put the PNG on the clipboard (macOS)

agenttab prices prints the price table agenttab uses, with its source and the day it was checked.
`;

class UsageError extends Error {}

interface Options {
  by: GroupBy;
  since: Date | null;
  repo: string | undefined;
  prs: boolean;
  json: boolean;
  verbose: boolean;
}

function startOfDay(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

function parseSince(value: string, now: Date): Date | null {
  if (value === "all") return null;
  const days = /^(\d+)d$/.exec(value);
  if (days && Number(days[1]) >= 1) {
    const start = startOfDay(now);
    start.setDate(start.getDate() - Number(days[1]) + 1);
    return start;
  }
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (ymd) {
    const date = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    if (date.getDate() === Number(ymd[3])) return date;
  }
  throw new UsageError(`--since takes 7d, 30d, a date like 2026-12-01, or all (got "${value}")`);
}

function isGroupBy(value: string): value is GroupBy {
  return Object.hasOwn(DIMENSIONS, value);
}

function parseOptions(argv: string[], now: Date): Options | "help" | "version" {
  const { values } = parseArgs({
    args: argv,
    options: {
      by: { type: "string" },
      since: { type: "string", default: "7d" },
      repo: { type: "string" },
      prs: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  if (values.help) return "help";
  if (values.version) return "version";

  const by = values.by ?? (values.prs ? "branch" : "repo");
  if (!isGroupBy(by)) throw new UsageError(`--by takes ${Object.keys(DIMENSIONS).join(", ")} (got "${by}")`);
  if (values.prs && by !== "branch") throw new UsageError("--prs works with --by branch");
  return {
    by,
    since: parseSince(values.since, now),
    repo: values.repo,
    prs: values.prs,
    json: values.json,
    verbose: values.verbose,
  };
}

interface CardOptions {
  /** Local midnight of the card's first day. */
  start: Date;
  days: number;
  repo: string | undefined;
  theme: Theme;
  showRepos: boolean;
  out: string | undefined;
  svgOnly: boolean;
  copy: boolean;
}

function parseCardOptions(argv: string[], now: Date): CardOptions | "help" {
  const { values } = parseArgs({
    args: argv,
    options: {
      since: { type: "string", default: "7d" },
      repo: { type: "string" },
      theme: { type: "string", default: "dark" },
      "show-repos": { type: "boolean", default: false },
      out: { type: "string" },
      "svg-only": { type: "boolean", default: false },
      copy: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return "help";

  if (values.copy && values["svg-only"]) throw new UsageError("--copy puts the PNG on the clipboard, so it doesn't go with --svg-only");
  if (values.copy && process.platform !== "darwin") throw new UsageError("--copy works on macOS only");
  const start = parseSince(values.since, now);
  if (start === null) throw new UsageError("a card covers a window with a start: --since 7d, 30d or a date");
  const days = Math.round((startOfDay(now).getTime() - start.getTime()) / 86_400_000) + 1;
  if (days < 1) throw new UsageError(`--since is after today (got "${values.since}")`);
  if (!isTheme(values.theme)) throw new UsageError(`--theme takes dark or light (got "${values.theme}")`);
  return {
    start,
    days,
    repo: values.repo,
    theme: values.theme,
    showRepos: values["show-repos"],
    out: values.out,
    svgOnly: values["svg-only"],
    copy: values.copy,
  };
}

function card(argv: string[], now: Date): void {
  const options = parseCardOptions(argv, now);
  if (options === "help") return void process.stdout.write(USAGE);

  const { events } = load(Object.values(SOURCES), previousStart(options.start, options.days), options.repo);
  const data = buildCardData(events, options.start, options.days);
  if (data.messages === 0) {
    process.stdout.write(`No Claude Code usage found ${periodPhrase(options.days)}.\nTry a wider window: agenttab card --since 30d\n`);
    return;
  }

  const svgPath = resolve(options.out ?? `agenttab-card-${data.period.last}.svg`);
  const svg = renderCardSvg(data, { theme: options.theme, showRepos: options.showRepos });
  writeFileSync(svgPath, svg);
  const png = options.svgOnly ? null : writePng(svg, svgPath.replace(/\.svg$/i, "") + ".png", options.copy);
  const text = shareText(data);
  const paths = png?.path ? `${png.path}\n${svgPath}` : svgPath;
  process.stdout.write(`${paths}\n\n${text}\n\nPost it: ${shareUrl(text)}\n${png ? `${png.note}\n` : ""}`);
}

const SCREENSHOT_IT = "open the SVG in a browser and screenshot it to attach (X takes PNG, not SVG)";

/** Renders the PNG when a browser is around. Never fails the command: the SVG is already written. */
function writePng(svg: string, path: string, copy: boolean): { path: string | null; note: string } {
  const browser = findBrowser(process.platform, process.env, isFile);
  if (browser === null) {
    return { path: null, note: `No Chrome, Edge or Brave found to make a PNG. Set AGENTTAB_BROWSER to one, or ${SCREENSHOT_IT}.` };
  }
  try {
    rasterize(svg, path, browser);
  } catch (error) {
    return { path: null, note: `Couldn't make the PNG with ${browser} (${(error as Error).message}), so ${SCREENSHOT_IT}.` };
  }
  if (!copy) {
    const offer = process.platform === "darwin" ? ", or rerun with --copy to paste it straight in" : "";
    return { path, note: `Attach the PNG to the post${offer}.` };
  }
  try {
    copyPng(path);
    return { path, note: "Copied the PNG to the clipboard. Paste it into the post." };
  } catch {
    return { path, note: "Couldn't copy the PNG to the clipboard, so attach the file to the post." };
  }
}

function pr(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      branch: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return void process.stdout.write(USAGE);
  if (positionals.length > 1) throw new UsageError("agenttab pr takes one PR number at most");
  const [raw] = positionals;
  const number = raw === undefined ? undefined : Number(raw.replace(/^#/, ""));
  if (number !== undefined && !(Number.isInteger(number) && number > 0)) throw new UsageError(`a PR number is a whole number like 42 (got "${raw}")`);

  const outcome = postReceipt({
    cwd: process.cwd(),
    number,
    branch: values.branch,
    dryRun: values["dry-run"],
    env: process.env,
    version: version(),
  });
  const { text, error } = describe(outcome);
  if (error) {
    process.stderr.write(`agenttab: ${text}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${text}\n`);
  if (outcome.kind === "preview") {
    process.stderr.write(outcome.pr ? `Dry run: this would go on #${outcome.pr.number}.\n` : "Dry run: no pull request found to put it on.\n");
  }
}

function team(argv: string[], now: Date): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      since: { type: "string", default: "30d" },
      repo: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return void process.stdout.write(USAGE);
  const since = parseSince(values.since, now);
  const prs = listMergedPullRequests(process.cwd(), values.repo);
  const inWindow = since === null ? prs : prs.filter((p) => p.mergedAt >= since);
  const repo = values.repo ?? createRepoResolver()(process.cwd())?.name ?? "this repo";
  const window = since === null ? "all time" : /^\d+d$/.test(values.since) ? `last ${values.since.slice(0, -1)} days` : `since ${values.since}`;
  const capped = prs.length === MERGED_LIMIT && (since === null || prs.every((p) => p.mergedAt >= since));
  const scope = `${repo} · ${window}${capped ? ` (newest ${MERGED_LIMIT} merged PRs)` : ""}`;
  process.stdout.write(renderTeam(teamStats(inWindow), { scope }));
}

function prices(argv: string[]): void {
  const { values } = parseArgs({ args: argv, options: { json: { type: "boolean", default: false } } });
  process.stdout.write(values.json ? `${JSON.stringify({ source: PRICE_SOURCE, models: PRICES }, null, 2)}\n` : renderPrices());
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  return pkg.version;
}

async function main(): Promise<void> {
  const now = new Date();
  const started = performance.now();
  const argv = process.argv.slice(2);
  if (argv[0] === "card") return card(argv.slice(1), now);
  if (argv[0] === "pr") return pr(argv.slice(1));
  if (argv[0] === "team") return team(argv.slice(1), now);
  if (argv[0] === "prices") return prices(argv.slice(1));
  if (argv[0] === "hook") {
    // The plugin's hook: whatever happens, print nothing but the hook's own answer and exit 0.
    try {
      process.stdout.write(hook(await readStdin(), process.env, version()));
    } catch {}
    return;
  }
  const options = parseOptions(argv, now);
  if (options === "help") return void process.stdout.write(USAGE);
  if (options === "version") return void process.stdout.write(`${version()}\n`);

  const { events, stats, roots, repoOfCwd } = load(Object.values(SOURCES), options.since, options.repo);

  const report = buildReport(events, options.by);

  let prs: Map<string, PullRequest> | undefined;
  if (options.prs) {
    const branches = new Map<string, BranchRef>();
    for (const event of events) {
      const root = event.repo === null ? undefined : roots.get(event.repo);
      if (root && event.branch && event.branch !== "HEAD") {
        branches.set(DIMENSIONS.branch.key(event), { root, branch: event.branch });
      }
    }
    prs = await findPullRequests(branches);
  }

  const view = { report, stats, since: options.since, until: now, ...(prs && { prs }) };
  const color = process.stdout.isTTY === true && !process.env.NO_COLOR;
  process.stdout.write(options.json ? renderJson(view) : renderTable(view, { color, width: process.stdout.columns }));

  if (options.verbose) {
    const log = (line: string) => process.stderr.write(`agenttab: ${line}\n`);
    log(`logs: ${join(claudeConfigDir(), "projects")}`);
    log(
      `files: ${stats.filesRead} read, ${stats.filesSkipped} skipped (untouched since the window began), ${stats.unreadableFiles} unreadable`,
    );
    log(
      `rows: ${stats.usageRows} usage rows, ${stats.duplicateRows} duplicates of a split message, malformed lines: ${stats.malformedLines}`,
    );
    for (const [cwd, repo] of [...repoOfCwd].sort()) log(`repo: ${cwd} -> ${repo ?? "(none)"}`);
    if (prs) log(`prs: ${prs.size} found`);
    log(`time: ${Math.round(performance.now() - started)}ms`);
  }
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

main().catch((error: unknown) => {
  const usage = error instanceof UsageError || (error as { code?: string }).code?.startsWith("ERR_PARSE_ARGS");
  process.stderr.write(`agenttab: ${(error as Error).message}\n`);
  if (usage) process.stderr.write(`\n${USAGE}`);
  process.exit(usage ? 2 : 1);
});
