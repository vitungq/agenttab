import type { MergedPullRequest } from "./prs.ts";
import { parseReceipt } from "./receipt.ts";

export const TEAM_WAITLIST_URL = "https://github.com/vitungq/agenttab/discussions/2";

export interface TeamStats {
  merged: number;
  withReceipt: number;
  /** Share of merged PRs that carry a receipt, 0 to 1. */
  coverage: number;
  /** Tokens-only receipts count toward coverage but carry no cost. */
  tokensOnly: number;
  /** Over the receipts with a cost; null when there are none. */
  cost: { prs: number; medianUsd: number; p90Usd: number; totalUsd: number } | null;
  /** Most total cost first. */
  byAuthor: { author: string; prs: number; totalUsd: number; medianUsd: number }[];
  /** The five most expensive PRs, most expensive first. */
  top: { number: number; title: string; author: string; costUsd: number }[];
}

/** The q-quantile of ascending `sorted`, interpolating between ranks. */
export function quantile(sorted: readonly number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const below = Math.floor(at);
  const lower = sorted[below]!;
  return lower + (at - below) * ((sorted[below + 1] ?? lower) - lower);
}

const ascending = (values: number[]) => values.sort((a, b) => a - b);
const sum = (values: readonly number[]) => values.reduce((total, n) => total + n, 0);

export function teamStats(prs: readonly MergedPullRequest[]): TeamStats {
  const receipts = prs.flatMap((pr) => {
    const receipt = parseReceipt(pr.body);
    return receipt === null ? [] : [{ pr, receipt }];
  });
  const priced = receipts.flatMap(({ pr, receipt }) => (receipt.mode === "cost" ? [{ ...pr, costUsd: receipt.costUsd }] : []));
  const costs = ascending(priced.map((p) => p.costUsd));

  const byAuthor = [...Map.groupBy(priced, (p) => p.author)]
    .map(([author, group]) => {
      const own = ascending(group.map((p) => p.costUsd));
      return { author, prs: own.length, totalUsd: sum(own), medianUsd: quantile(own, 0.5) };
    })
    .sort((a, b) => b.totalUsd - a.totalUsd || b.prs - a.prs);

  return {
    merged: prs.length,
    withReceipt: receipts.length,
    coverage: prs.length === 0 ? 0 : receipts.length / prs.length,
    tokensOnly: receipts.length - priced.length,
    cost:
      costs.length === 0
        ? null
        : { prs: costs.length, medianUsd: quantile(costs, 0.5), p90Usd: quantile(costs, 0.9), totalUsd: sum(costs) },
    byAuthor,
    top: priced
      .toSorted((a, b) => b.costUsd - a.costUsd)
      .slice(0, 5)
      .map(({ number, title, author, costUsd }) => ({ number, title, author, costUsd })),
  };
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format;
const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

/** Pads cells into columns, aligned per column by `align`: "l" left, "r" right. */
function columns(rows: string[][], align: string): string[] {
  const widths = rows[0]!.map((_, col) => Math.max(...rows.map((cells) => cells[col]!.length)));
  return rows.map((cells) =>
    cells
      .map((text, col) => (align[col] === "r" ? text.padStart(widths[col]!) : text.padEnd(widths[col]!)))
      .join("  ")
      .trimEnd(),
  );
}

const truncate = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

export function renderTeam(stats: TeamStats, { scope }: { scope: string }): string {
  const out = [`Agent cost per merged PR · ${scope}`, ""];
  if (stats.merged === 0) {
    out.push("No merged pull requests in this window.");
  } else {
    out.push(`${plural(stats.merged, "merged PR")}, ${stats.withReceipt} with an agent receipt (${percent(stats.coverage)})`);
    if (stats.cost) {
      const { prs, medianUsd, p90Usd, totalUsd } = stats.cost;
      out.push(`Per PR: median ${usd(medianUsd)} · p90 ${usd(p90Usd)} · total ${usd(totalUsd)} across ${plural(prs, "PR")} with a cost`);
    }
    if (stats.tokensOnly > 0) out.push(`Tokens-only receipts, without a cost: ${stats.tokensOnly}`);
    if (stats.withReceipt === 0) {
      out.push("None has a receipt yet. agenttab pr puts one on a PR, and the Claude Code plugin does it on every push.");
    }
    if (stats.byAuthor.length > 0) {
      out.push(
        "",
        ...columns(
          [["author", "PRs", "total", "median"], ...stats.byAuthor.map((a) => [a.author, String(a.prs), usd(a.totalUsd), usd(a.medianUsd)])],
          "lrrr",
        ),
        "",
        "Most expensive",
        ...columns(
          stats.top.map((p) => [`#${p.number}`, usd(p.costUsd), p.author, truncate(p.title, 60)]),
          "lrll",
        ),
      );
    }
  }
  out.push("", `Cost per merged PR for your whole team, every week: join the waitlist at ${TEAM_WAITLIST_URL}`);
  return `${out.join("\n")}\n`;
}
