import { rateFor } from "./prices.ts";
import type { Tokens, UsageEvent } from "./types.ts";

export type GroupBy = "repo" | "branch" | "model" | "day" | "session";

export const NO_REPO = "(no repo)";
const NO_BRANCH = "(no branch)";

interface Dimension {
  header: string;
  key(event: UsageEvent): string;
  label?(event: UsageEvent): string;
  /** Rows sort by cost, except timelines which read in order. */
  chronological?: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
export const localDay = (ts: Date) => `${ts.getFullYear()}-${pad2(ts.getMonth() + 1)}-${pad2(ts.getDate())}`;

export const DIMENSIONS: Record<GroupBy, Dimension> = {
  repo: { header: "repo", key: (e) => e.repo ?? NO_REPO },
  branch: { header: "branch", key: (e) => `${e.repo ?? NO_REPO}:${e.branch ?? NO_BRANCH}` },
  model: { header: "model", key: (e) => e.model },
  day: { header: "day", key: (e) => localDay(e.ts), chronological: true },
  session: {
    header: "session",
    key: (e) => e.sessionId,
    label: (e) => `${e.sessionId.slice(0, 8)} ${e.repo ?? NO_REPO}`,
  },
};

export interface Totals {
  costUsd: number;
  sessions: number;
  messages: number;
  tokens: Tokens;
  /** Share of prompt tokens served from cache. */
  cacheHitRate: number;
}

export interface Row extends Totals {
  key: string;
  label: string;
}

export interface Report {
  by: GroupBy;
  rows: Row[];
  total: Totals;
  unpriced: { model: string; messages: number }[];
}

export function aggregate(events: readonly UsageEvent[]): Totals {
  const tokens: Tokens = { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 };
  const sessions = new Set<string>();
  let cost = 0;
  for (const event of events) {
    cost += event.costUsd;
    sessions.add(event.sessionId);
    tokens.input += event.tokens.input;
    tokens.output += event.tokens.output;
    tokens.cacheWrite5m += event.tokens.cacheWrite5m;
    tokens.cacheWrite1h += event.tokens.cacheWrite1h;
    tokens.cacheRead += event.tokens.cacheRead;
  }
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
  return {
    costUsd: cost,
    sessions: sessions.size,
    messages: events.length,
    tokens,
    cacheHitRate: prompt === 0 ? 0 : tokens.cacheRead / prompt,
  };
}

export function buildReport(events: readonly UsageEvent[], by: GroupBy): Report {
  const dimension = DIMENSIONS[by];
  const rows: Row[] = [...Map.groupBy(events, dimension.key)].map(([key, group]) => ({
    key,
    label: dimension.label?.(group[0]!) ?? key,
    ...aggregate(group),
  }));
  rows.sort(dimension.chronological ? (a, b) => a.key.localeCompare(b.key) : (a, b) => b.costUsd - a.costUsd || b.messages - a.messages);

  const unpriced = [...Map.groupBy(events.filter((e) => rateFor(e.model) === undefined), (e) => e.model)]
    .map(([model, group]) => ({ model, messages: group.length }))
    .sort((a, b) => b.messages - a.messages);

  return { by, rows, total: aggregate(events), unpriced };
}
