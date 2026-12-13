import { compact } from "./render.js";
import { aggregate } from "./report.js";
export const HOME_URL = "https://github.com/vitungq/agenttab";
export const START = "<!-- agenttab:start -->";
export const END = "<!-- agenttab:end -->";
const DATA = /<!-- agenttab:data (\{[^>]*\}) -->/;
const IDLE_MINUTES = 15;
const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;
export const totalTokens = (t) => t.input + t.output + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;
function activeMinutes(times) {
    let active = 0;
    for (let i = 1; i < times.length; i++) {
        const gap = times[i] - times[i - 1];
        if (gap <= IDLE_MINUTES * 60_000)
            active += gap;
    }
    return Math.round(active / 60_000);
}
/** `events` must be non-empty: a branch without usage gets no receipt. */
export function buildReceipt(events, mode, version) {
    const totals = aggregate(events);
    const times = events.map((e) => e.ts.getTime()).sort((a, b) => a - b);
    const head = { v: 1, agenttab: version };
    const core = {
        messages: totals.messages,
        sessions: totals.sessions,
        tokens: totals.tokens,
        cacheHitRate: round(totals.cacheHitRate, 3),
        activeMinutes: activeMinutes(times),
        firstTs: new Date(times[0]).toISOString(),
        lastTs: new Date(times.at(-1)).toISOString(),
    };
    const models = [...Map.groupBy(events, (e) => e.model)].map(([model, group]) => ({
        model,
        messages: group.length,
        tokens: group.reduce((sum, e) => sum + totalTokens(e.tokens), 0),
        costUsd: group.reduce((sum, e) => sum + e.costUsd, 0),
    }));
    const basis = (m) => (mode === "cost" ? m.costUsd : m.tokens);
    const whole = models.reduce((sum, m) => sum + basis(m), 0);
    models.sort((a, b) => basis(b) - basis(a) || b.messages - a.messages);
    const usage = (m) => ({
        model: m.model,
        messages: m.messages,
        tokens: m.tokens,
        share: whole === 0 ? 0 : round(basis(m) / whole, 3),
    });
    if (mode === "tokens")
        return { ...head, mode, ...core, models: models.map(usage) };
    return {
        ...head,
        mode,
        costUsd: round(totals.costUsd, 4),
        ...core,
        models: models.map((m) => ({ ...usage(m), costUsd: round(m.costUsd, 4) })),
    };
}
/** "claude-opus-5-5" -> "Opus 5.5", "claude-haiku-4-5-20251001" -> "Haiku 4.5". Other ids pass through. */
export function modelName(id) {
    const at = id.indexOf("claude-");
    const match = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(at > 0 ? id.slice(at) : id);
    if (!match)
        return id;
    const family = match[1];
    return `${family[0].toUpperCase()}${family.slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ""}`;
}
const usdFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const intFormat = new Intl.NumberFormat("en-US");
const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const usd = (n) => (n > 0 && n < 0.005 ? "<$0.01" : usdFormat.format(n));
const percent = (fraction) => `${Math.round(fraction * 100)}%`;
/** Like percent, but a sliver never reads as 0% or 100%. */
const sharePercent = (f) => (f > 0 && f < 0.005 ? "<1%" : f >= 0.995 && f < 1 ? ">99%" : percent(f));
const plural = (n, word) => `${intFormat.format(n)} ${n === 1 ? word : `${word}s`}`;
const cell = (text) => text.replace(/[|<>]/g, (c) => `&#${c.charCodeAt(0)};`);
function duration(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}
/** The one-line summary: "$4.12 · 38 messages · 1.2M tokens · Opus 5.5 · 97% cache hits · 2h 10m active". */
export function receiptLine(receipt) {
    const top = receipt.models[0];
    return [
        ...(receipt.mode === "cost" ? [usd(receipt.costUsd)] : []),
        plural(receipt.messages, "message"),
        `${compact(totalTokens(receipt.tokens))} tokens`,
        ...(top ? [cell(modelName(top.model))] : []),
        `${percent(receipt.cacheHitRate)} cache hits`,
        ...(receipt.activeMinutes > 0 ? [`${duration(receipt.activeMinutes)} active`] : []),
    ].join(" · ");
}
function modelTable(receipt) {
    if (receipt.mode === "cost") {
        return [
            "| Model | Messages | Tokens | Cost | Share |",
            "| :-- | --: | --: | --: | --: |",
            ...receipt.models.map((m) => `| ${cell(modelName(m.model))} | ${intFormat.format(m.messages)} | ${compact(m.tokens)} | ${usd(m.costUsd)} | ${sharePercent(m.share)} |`),
        ];
    }
    return [
        "| Model | Messages | Tokens | Share |",
        "| :-- | --: | --: | --: |",
        ...receipt.models.map((m) => `| ${cell(modelName(m.model))} | ${intFormat.format(m.messages)} | ${compact(m.tokens)} | ${sharePercent(m.share)} |`),
    ];
}
/** JSON with < and > escaped, so no value can close the HTML comment that carries it. */
const payload = (receipt) => JSON.stringify(receipt).replace(/[<>]/g, (c) => `\\u00${c.charCodeAt(0).toString(16)}`);
/** The PR body section, START to END, with LF line endings. */
export function renderSection(receipt) {
    const t = receipt.tokens;
    const span = dayFormat.formatRange(new Date(receipt.firstTs), new Date(receipt.lastTs));
    const kinds = `${compact(t.input)} input, ${compact(t.output)} output, ${compact(t.cacheRead)} cache read, ${compact(t.cacheWrite5m + t.cacheWrite1h)} cache write tokens`;
    const credit = `receipt by [agenttab](${HOME_URL})${receipt.mode === "cost" ? " · Claude Code at API list prices" : ""}`;
    return [
        START,
        `**Agent tab:** ${receiptLine(receipt)}`,
        `<sub>${credit}</sub>`,
        "",
        "<details><summary>By model</summary>",
        "",
        ...modelTable(receipt),
        "",
        `${plural(receipt.sessions, "session")} · ${span} · ${kinds}`,
        "",
        "</details>",
        `<!-- agenttab:data ${payload(receipt)} -->`,
        END,
    ].join("\n");
}
/**
 * Puts `section` into `body`: in place of the existing START..END section if there is one, after the
 * body otherwise. Text outside the section is kept byte for byte, and the section takes the body's
 * line endings, so upserting the same section again returns the same body.
 */
export function upsertSection(body, section) {
    const eol = body.includes("\r\n") ? "\r\n" : "\n";
    const fitted = eol === "\n" ? section : section.replaceAll("\n", eol);
    const end = body.indexOf(END);
    const start = end < 0 ? -1 : body.lastIndexOf(START, end);
    if (start >= 0)
        return body.slice(0, start) + fitted + body.slice(end + END.length);
    if (body === "")
        return fitted;
    const gap = body.endsWith(eol + eol) ? "" : body.endsWith(eol) ? eol : eol + eol;
    return body + gap + fitted;
}
const isCount = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0;
const isRecord = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
function isReceipt(x) {
    if (!isRecord(x) || x.v !== 1 || typeof x.agenttab !== "string")
        return false;
    if (x.mode !== "cost" && x.mode !== "tokens")
        return false;
    const costed = x.mode === "cost";
    if (costed && !isCount(x.costUsd))
        return false;
    const tokens = x.tokens;
    if (!isRecord(tokens) || !["input", "output", "cacheWrite5m", "cacheWrite1h", "cacheRead"].every((k) => isCount(tokens[k])))
        return false;
    if (![x.messages, x.sessions, x.cacheHitRate, x.activeMinutes].every(isCount))
        return false;
    if (typeof x.firstTs !== "string" || typeof x.lastTs !== "string")
        return false;
    return (Array.isArray(x.models) &&
        x.models.every((m) => isRecord(m) &&
            typeof m.model === "string" &&
            [m.messages, m.tokens, m.share].every(isCount) &&
            (!costed || isCount(m.costUsd))));
}
/** The receipt payload in a PR body, or null when there is none or it doesn't parse as a v1 receipt. */
export function parseReceipt(body) {
    const match = DATA.exec(body);
    if (!match)
        return null;
    try {
        const value = JSON.parse(match[1]);
        return isReceipt(value) ? value : null;
    }
    catch {
        return null;
    }
}
