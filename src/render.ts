import type { CollectStats } from "./pipeline.ts";
import { PRICE_SOURCE, PRICES, US_ONLY_MULTIPLIER, WEB_SEARCH_USD, type Rates } from "./prices.ts";
import type { PullRequest } from "./prs.ts";
import { DIMENSIONS, type Report, type Totals } from "./report.ts";

export interface View {
  report: Report;
  stats: CollectStats;
  since: Date | null;
  until: Date;
  /** Present only when PRs were requested, keyed by row key. */
  prs?: Map<string, PullRequest>;
}

const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const intFormat = new Intl.NumberFormat("en-US");
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

const usd = (n: number) => usdFormat.format(n);

const UNITS: ReadonlyArray<[number, string]> = [
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "k"],
];

export function compact(n: number): string {
  for (const [size, unit] of UNITS) {
    if (n >= size * 0.9995) {
      const value = n / size;
      return `${value >= 99.95 ? value.toFixed(0) : value.toFixed(1).replace(/\.0$/, "")}${unit}`;
    }
  }
  return String(Math.round(n));
}

interface Column {
  header: string;
  cell(totals: Totals): string;
}

const METRICS: readonly Column[] = [
  { header: "cost", cell: (t) => usd(t.costUsd) },
  { header: "sessions", cell: (t) => intFormat.format(t.sessions) },
  { header: "messages", cell: (t) => intFormat.format(t.messages) },
  { header: "input", cell: (t) => compact(t.tokens.input) },
  { header: "output", cell: (t) => compact(t.tokens.output) },
  { header: "cache read", cell: (t) => compact(t.tokens.cacheRead) },
  { header: "cache hit", cell: (t) => `${Math.round(t.cacheHitRate * 100)}%` },
];

const MAX_LABEL = 44;
const MAX_PR = 56;

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function paint(enabled: boolean) {
  const wrap = (code: string) => (text: string) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: wrap("1"), dim: wrap("2"), yellow: wrap("33") };
}

function formatRange(since: Date | null, until: Date): string {
  return since === null ? "all time" : dayFormat.formatRange(since, until);
}

export function renderTable(view: View, { color, width }: { color: boolean; width?: number | undefined }): string {
  const { report, stats, prs } = view;
  const c = paint(color);
  const range = formatRange(view.since, view.until);

  if (report.total.messages === 0) {
    return `No Claude Code usage found for ${range}.\nTry a wider window: agenttab --since 30d\n`;
  }

  const header = [DIMENSIONS[report.by].header, ...METRICS.map((m) => m.header)];
  const body = report.rows.map((row) => [truncate(row.label, MAX_LABEL), ...METRICS.map((m) => m.cell(row))]);
  const total = ["total", ...METRICS.map((m) => m.cell(report.total))];
  const widths = header.map((_, col) => Math.max(...[header, ...body, total].map((cells) => cells[col]!.length)));

  const showPrs = prs !== undefined && prs.size > 0;
  if (showPrs) {
    const used = widths.reduce((sum, w) => sum + w + 2, 0);
    const room = width === undefined ? MAX_PR : Math.max(16, Math.min(MAX_PR, width - used));
    header.push("pr");
    total.push("");
    report.rows.forEach((row, i) => {
      const pr = prs.get(row.key);
      body[i]!.push(pr ? truncate(`#${pr.number} ${pr.title}`, room) : "");
    });
    widths.push(Math.max(...[header, ...body].map((cells) => cells.at(-1)!.length)));
  }

  const leftAligned = (col: number) => col === 0 || (showPrs && col === header.length - 1);
  const line = (cells: string[], style: (col: number, text: string) => string = (_, text) => text) =>
    cells
      .map((cell, col) => style(col, leftAligned(col) ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!)))
      .join("  ")
      .trimEnd();
  const rule = c.dim("─".repeat(line(header).length));

  const out = [
    `${c.bold("Claude Code spend")} ${c.dim(`· ${range} · by ${report.by}`)}`,
    "",
    c.dim(line(header)),
    ...body.map((cells) => line(cells, (col, text) => (col === 1 ? c.bold(text) : text))),
    rule,
    c.bold(line(total)),
    "",
    c.dim(
      `${intFormat.format(report.total.messages)} API messages · ${intFormat.format(stats.duplicateRows)} duplicate log rows deduped · API list prices`,
    ),
  ];
  if (prs !== undefined && prs.size === 0) out.push(c.dim("No pull requests found for these branches."));
  if (report.unpriced.length > 0) {
    const list = report.unpriced.map((u) => `${u.model} (${intFormat.format(u.messages)})`).join(", ");
    out.push(c.yellow(`Unpriced models, counted as $0: ${list}`));
  }
  return `${out.join("\n")}\n`;
}

export function renderJson(view: View): string {
  const { report, stats, prs } = view;
  return `${JSON.stringify(
    {
      since: view.since?.toISOString() ?? null,
      until: view.until.toISOString(),
      by: report.by,
      rows: report.rows.map((row) => (prs ? { ...row, pr: prs.get(row.key) ?? null } : row)),
      total: report.total,
      unpricedModels: report.unpriced,
      stats,
    },
    null,
    2,
  )}\n`;
}

/** "$8", "$0.20", "$12.50", "$0.125": cents always, more places only when the price has them. */
function listPrice(n: number): string {
  const places = (String(n).split(".")[1] ?? "").length;
  return `$${Number.isInteger(n) ? n : n.toFixed(Math.max(2, places))}`;
}

/** The price table `agenttab prices` prints, with its source and the day it was checked. */
export function renderPrices(): string {
  const cells = (r: Rates) => [r.input, r.cacheWrite5m, r.cacheWrite1h, r.cacheRead, r.output].map(listPrice);
  const rows: string[][] = [["model", "input", "5m write", "1h write", "cache read", "output", "fast in / out", "US-only"]];
  for (const p of PRICES) {
    const fast = p.fast ? `${listPrice(p.fast.input)} / ${listPrice(p.fast.output)}${p.fast.until ? ` to ${p.fast.until}` : ""}` : "";
    const us = p.usOnly ? `${US_ONLY_MULTIPLIER}x` : "";
    rows.push([p.id, ...cells(p.rates), fast, us]);
    if (p.longContext) rows.push([`  prompt > ${intFormat.format(p.longContext.prompt)}`, ...cells(p.longContext.rates), "", us]);
  }
  const widths = rows[0]!.map((_, col) => Math.max(...rows.map((cells) => cells[col]!.length)));
  const table = rows.map((cells) =>
    cells
      .map((cell, col) => (col === 0 ? cell.padEnd(widths[col]!) : cell.padStart(widths[col]!)))
      .join("  ")
      .trimEnd(),
  );
  return `${[
    "Anthropic API list prices, USD per million tokens",
    `Source: ${PRICE_SOURCE.url} (checked ${PRICE_SOURCE.checked})`,
    "",
    ...table,
    "",
    "A prompt counts input, cache reads and cache writes. Fast mode keeps the cache multipliers on top.",
    `Web search: ${listPrice(WEB_SEARCH_USD * 1000)} per 1,000 searches. US-only: inference_geo "us".`,
    "Models not listed here are reported as unpriced and counted as $0.",
  ].join("\n")}\n`;
}
