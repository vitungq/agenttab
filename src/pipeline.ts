import { statSync } from "node:fs";
import { attemptCost, attemptLabel, WEB_SEARCH_USD } from "./prices.ts";
import { createRepoResolver } from "./repo.ts";
import type { RawEvent, Source, UsageEvent } from "./types.ts";

/** Row counts cover only events inside the window. */
export interface CollectStats {
  filesRead: number;
  /** Last modified before the window starts, so they cannot hold events inside it. */
  filesSkipped: number;
  unreadableFiles: number;
  usageRows: number;
  duplicateRows: number;
  malformedLines: number;
}

/**
 * Events since `since` (and on `branch`, when given) from every source. Claude Code writes one API message as
 * several rows; the first row per eventId stands for all of them, and the rest are only counted.
 */
export function collect(sources: Iterable<Source>, since: Date | null, branch?: string): { events: RawEvent[]; stats: CollectStats } {
  const stats: CollectStats = {
    filesRead: 0,
    filesSkipped: 0,
    unreadableFiles: 0,
    usageRows: 0,
    duplicateRows: 0,
    malformedLines: 0,
  };
  const unique = new Map<string, { event: RawEvent; rows: number }>();
  for (const source of sources) {
    for (const path of source.discover()) {
      try {
        if (since !== null && statSync(path).mtimeMs < since.getTime()) {
          stats.filesSkipped++;
          continue;
        }
        const parsed = source.parse(path, branch);
        for (const event of parsed.events) {
          const seen = unique.get(event.eventId);
          if (seen) seen.rows++;
          else unique.set(event.eventId, { event, rows: 1 });
        }
        stats.malformedLines += parsed.malformedLines;
        stats.filesRead++;
      } catch {
        stats.unreadableFiles++;
      }
    }
  }
  const events: RawEvent[] = [];
  for (const { event, rows } of unique.values()) {
    if (since !== null && event.ts < since) continue;
    events.push(event);
    stats.usageRows += rows;
  }
  stats.duplicateRows = stats.usageRows - events.length;
  return { events, stats };
}

/** Prices each attempt and the web searches. An attempt the table can't price adds $0 and its label to `unpriced`. */
export function price(event: Omit<UsageEvent, "costUsd" | "unpriced">): UsageEvent {
  let cost = event.webSearches * WEB_SEARCH_USD;
  const unpriced: string[] = [];
  for (const attempt of event.attempts) {
    const usd = attemptCost(attempt, event.ts, event.usOnly);
    if (usd === undefined) unpriced.push(attemptLabel(attempt));
    else cost += usd;
  }
  return { ...event, costUsd: cost, unpriced };
}

export interface Loaded {
  events: UsageEvent[];
  stats: CollectStats;
  /** Main checkout per repo name, for asking gh about a repo's branches. */
  roots: Map<string, string>;
  repoOfCwd: Map<string, string | null>;
}

/** Collects events since `since`, names each one's repo, prices it, and keeps only `repo` and `branch` when given. */
export function load(sources: Iterable<Source>, since: Date | null, repo: string | undefined, branch?: string): Loaded {
  const { events: raw, stats } = collect(sources, since, branch);
  const resolveRepo = createRepoResolver();
  const roots = new Map<string, string>();
  const repoOfCwd = new Map<string, string | null>();
  const wanted = repo?.toLowerCase();
  const events: UsageEvent[] = [];
  for (const event of raw) {
    const ref = resolveRepo(event.cwd);
    if (ref?.root) roots.set(ref.name, ref.root);
    repoOfCwd.set(event.cwd, ref?.name ?? null);
    if (wanted !== undefined && ref?.name.toLowerCase() !== wanted) continue;
    events.push(price({ ...event, repo: ref?.name ?? null }));
  }
  return { events, stats, roots, repoOfCwd };
}
