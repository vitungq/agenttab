import { statSync } from "node:fs";
import { costUsd, rateFor } from "./prices.js";
import { createRepoResolver } from "./repo.js";
/** Claude Code writes one API message as several rows; the first row per eventId stands for all of them. */
export function dedupe(rows) {
    const unique = new Map();
    for (const row of rows)
        if (!unique.has(row.eventId))
            unique.set(row.eventId, row);
    return [...unique.values()];
}
export function collect(sources, since) {
    const stats = {
        filesRead: 0,
        filesSkipped: 0,
        unreadableFiles: 0,
        usageRows: 0,
        duplicateRows: 0,
        malformedLines: 0,
    };
    const rows = [];
    for (const source of sources) {
        for (const path of source.discover()) {
            try {
                if (since !== null && statSync(path).mtimeMs < since.getTime()) {
                    stats.filesSkipped++;
                    continue;
                }
                const parsed = source.parse(path);
                for (const event of parsed.events)
                    rows.push(event);
                stats.malformedLines += parsed.malformedLines;
                stats.filesRead++;
            }
            catch {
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
export function price(event) {
    const rate = rateFor(event.model);
    return { ...event, costUsd: rate === undefined ? 0 : costUsd(rate, event.tokens, event.speed) };
}
/** Collects events since `since`, names each one's repo, prices it, and keeps only `repo` when given. */
export function load(sources, since, repo) {
    const { events: raw, stats } = collect(sources, since);
    const resolveRepo = createRepoResolver();
    const roots = new Map();
    const repoOfCwd = new Map();
    const wanted = repo?.toLowerCase();
    const events = [];
    for (const event of raw) {
        const ref = resolveRepo(event.cwd);
        if (ref?.root)
            roots.set(ref.name, ref.root);
        repoOfCwd.set(event.cwd, ref?.name ?? null);
        if (wanted !== undefined && ref?.name.toLowerCase() !== wanted)
            continue;
        events.push(price({ ...event, repo: ref?.name ?? null }));
    }
    return { events, stats, roots, repoOfCwd };
}
