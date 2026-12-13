import { statSync } from "node:fs";
import { costUsd, rateFor } from "./prices.ts";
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

/** Claude Code writes one API message as several rows; the first row per eventId stands for all of them. */
export function dedupe(rows: Iterable<RawEvent>): RawEvent[] {
  const unique = new Map<string, RawEvent>();
  for (const row of rows) if (!unique.has(row.eventId)) unique.set(row.eventId, row);
  return [...unique.values()];
}

export function collect(sources: Iterable<Source>, since: Date | null): { events: RawEvent[]; stats: CollectStats } {
  const stats: CollectStats = {
    filesRead: 0,
    filesSkipped: 0,
    unreadableFiles: 0,
    usageRows: 0,
    duplicateRows: 0,
    malformedLines: 0,
  };
  const rows: RawEvent[] = [];
  for (const source of sources) {
    for (const path of source.discover()) {
      try {
        if (since !== null && statSync(path).mtimeMs < since.getTime()) {
          stats.filesSkipped++;
          continue;
        }
        const parsed = source.parse(path);
        for (const event of parsed.events) rows.push(event);
        stats.malformedLines += parsed.malformedLines;
        stats.filesRead++;
      } catch {
        stats.unreadableFiles++;
      }
    }
  }
  const unique = dedupe(rows);
  const events = since === null ? unique : unique.filter((event) => event.ts >= since);
  const kept = new Set(events.map((event) => event.eventId));
  stats.usageRows = rows.filter((row) => kept.has(row.eventId)).length;
  stats.duplicateRows = stats.usageRows - events.length;
  return { events, stats };
}

export function price(event: Omit<UsageEvent, "costUsd">): UsageEvent {
  const rate = rateFor(event.model);
  return { ...event, costUsd: rate === undefined ? 0 : costUsd(rate, event.tokens, event.speed) };
}

export interface Loaded {
  events: UsageEvent[];
  stats: CollectStats;
  /** Main checkout per repo name, for asking gh about a repo's branches. */
  roots: Map<string, string>;
  repoOfCwd: Map<string, string | null>;
}

/** Collects events since `since`, names each one's repo, prices it, and keeps only `repo` when given. */
export function load(sources: Iterable<Source>, since: Date | null, repo: string | undefined): Loaded {
  const { events: raw, stats } = collect(sources, since);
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
