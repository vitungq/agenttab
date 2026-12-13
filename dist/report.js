import { rateFor } from "./prices.js";
export const NO_REPO = "(no repo)";
const NO_BRANCH = "(no branch)";
const pad2 = (n) => String(n).padStart(2, "0");
export const localDay = (ts) => `${ts.getFullYear()}-${pad2(ts.getMonth() + 1)}-${pad2(ts.getDate())}`;
export const DIMENSIONS = {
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
export function aggregate(events) {
    const tokens = { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 };
    const sessions = new Set();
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
export function buildReport(events, by) {
    const dimension = DIMENSIONS[by];
    const rows = [...Map.groupBy(events, dimension.key)].map(([key, group]) => ({
        key,
        label: dimension.label?.(group[0]) ?? key,
        ...aggregate(group),
    }));
    rows.sort(dimension.chronological ? (a, b) => a.key.localeCompare(b.key) : (a, b) => b.costUsd - a.costUsd || b.messages - a.messages);
    const unpriced = [...Map.groupBy(events.filter((e) => rateFor(e.model) === undefined), (e) => e.model)]
        .map(([model, group]) => ({ model, messages: group.length }))
        .sort((a, b) => b.messages - a.messages);
    return { by, rows, total: aggregate(events), unpriced };
}
