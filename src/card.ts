import { aggregate, localDay } from "./report.ts";
import type { UsageEvent } from "./types.ts";

/** Everything the share card shows. Holds no paths, branches or session ids, so the card cannot leak them. */
export interface CardData {
  /** Local days, yyyy-mm-dd, both ends inclusive. */
  period: { first: string; last: string; days: number };
  costUsd: number;
  /** Cost change against the previous period of the same length, as a fraction (0.25 is +25%). null when that period cost nothing. */
  change: number | null;
  messages: number;
  outputTokens: number;
  /** Share of prompt tokens served from cache, 0 to 1. */
  cacheHitRate: number;
  /** Model id with the highest cost; null when the period has no usage. */
  topModel: string | null;
  /** One entry per day of the period, in order, days without usage included. */
  daily: { day: string; costUsd: number }[];
  repoCount: number;
  /** The three most expensive repos, most expensive first. */
  topRepos: { name: string; costUsd: number }[];
}

const MAX_REPOS = 3;

function addDays(date: Date, days: number): Date {
  const shifted = new Date(date);
  shifted.setDate(shifted.getDate() + days);
  return shifted;
}

/** Where the period before a `days`-long period starting at `start` begins. */
export const previousStart = (start: Date, days: number): Date => addDays(start, -days);

function costBy<T>(events: readonly UsageEvent[], key: (event: UsageEvent) => T) {
  return [...Map.groupBy(events, key)]
    .map(([k, group]) => ({ key: k, costUsd: group.reduce((sum, e) => sum + e.costUsd, 0), messages: group.length }))
    .sort((a, b) => b.costUsd - a.costUsd || b.messages - a.messages);
}

/**
 * `start` is local midnight of the period's first day. Events from the period of the same length
 * before it give the change; events outside both periods are ignored.
 */
export function buildCardData(events: readonly UsageEvent[], start: Date, days: number): CardData {
  const end = addDays(start, days);
  const prevStart = previousStart(start, days);
  const current = events.filter((e) => e.ts >= start && e.ts < end);
  const previousCost = events.filter((e) => e.ts >= prevStart && e.ts < start).reduce((sum, e) => sum + e.costUsd, 0);

  const totals = aggregate(current);
  const byDay = new Map(costBy(current, (e) => localDay(e.ts)).map((d) => [d.key, d.costUsd]));
  const daily = Array.from({ length: days }, (_, i) => {
    const day = localDay(addDays(start, i));
    return { day, costUsd: byDay.get(day) ?? 0 };
  });
  const repos = costBy(
    current.filter((e) => e.repo !== null),
    (e) => e.repo!,
  );

  return {
    period: { first: daily[0]!.day, last: daily.at(-1)!.day, days },
    costUsd: totals.costUsd,
    change: previousCost > 0 ? totals.costUsd / previousCost - 1 : null,
    messages: totals.messages,
    outputTokens: totals.tokens.output,
    cacheHitRate: totals.cacheHitRate,
    topModel: costBy(current, (e) => e.model)[0]?.key ?? null,
    daily,
    repoCount: repos.length,
    topRepos: repos.slice(0, MAX_REPOS).map((r) => ({ name: r.key, costUsd: r.costUsd })),
  };
}

const cents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
export const intFormat = new Intl.NumberFormat("en-US");

/** Cents until the cents stop mattering: $34.94, $1,235. */
export const headlineUsd = (n: number): string => (n >= 1000 ? dollars : cents).format(n);

export const percent = (fraction: number): string => `${Math.round(fraction * 100)}%`;

/** "this week" for the default 7 days, otherwise how many days the card covers. */
export const periodPhrase = (days: number): string => (days === 7 ? "this week" : days === 1 ? "today" : `for the last ${days} days`);

export function shareText(data: CardData): string {
  const messages = `${intFormat.format(data.messages)} ${data.messages === 1 ? "message" : "messages"}`;
  return `My Claude Code tab ${periodPhrase(data.period.days)}: ${headlineUsd(data.costUsd)} across ${messages}, ${percent(data.cacheHitRate)} cache hits. What's yours? npx agenttab`;
}

export const shareUrl = (text: string): string => `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
