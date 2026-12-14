import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
export function claudeConfigDir() {
    return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}
/** Every transcript under projects/, including <session>/subagents/*.jsonl. */
function discover() {
    const root = join(claudeConfigDir(), "projects");
    if (!existsSync(root))
        return [];
    return readdirSync(root, { recursive: true, encoding: "utf8" })
        .filter((rel) => rel.endsWith(".jsonl"))
        .map((rel) => join(root, rel));
}
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const str = (value) => (typeof value === "string" && value !== "" ? value : null);
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const TOKEN_FIELDS = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"];
/** A usage object's tokens. Cache writes without a 5m/1h breakdown are 5-minute writes, the API's default. */
function tokensOf(usage) {
    const breakdown = usage.cache_creation;
    const split = isRecord(breakdown);
    return {
        input: num(usage.input_tokens),
        output: num(usage.output_tokens),
        cacheRead: num(usage.cache_read_input_tokens),
        cacheWrite5m: split ? num(breakdown.ephemeral_5m_input_tokens) : num(usage.cache_creation_input_tokens),
        cacheWrite1h: split ? num(breakdown.ephemeral_1h_input_tokens) : 0,
    };
}
const speedOf = (value, otherwise) => (value === "fast" || value === "standard" ? value : otherwise);
/**
 * Each billed model call in a response. The top-level usage covers only the call that produced the message;
 * usage.iterations, when present, lists every call (a compaction, a declined attempt, the fallback that
 * answered), each counted once. A declined attempt with no output, which a fallback model took over, is left
 * out: it is billed only in some refusal categories, and the log doesn't record which.
 */
function attemptsOf(usage, model) {
    const speed = speedOf(usage.speed, "standard");
    const entries = Array.isArray(usage.iterations)
        ? usage.iterations.filter((entry) => isRecord(entry) && TOKEN_FIELDS.some((field) => typeof entry[field] === "number"))
        : [];
    if (entries.length === 0)
        return [{ model, tokens: tokensOf(usage), speed }];
    const lastFallback = entries.findLastIndex((entry) => entry.type === "fallback_message");
    return entries
        .filter((entry, i) => !(i < lastFallback && entry.type !== "compaction" && num(entry.output_tokens) === 0))
        .map((entry) => ({ model: str(entry.model) ?? model, tokens: tokensOf(entry), speed: speedOf(entry.speed, speed) }));
}
const sum = (attempts) => attempts.reduce((t, { tokens: a }) => ({
    input: t.input + a.input,
    output: t.output + a.output,
    cacheRead: t.cacheRead + a.cacheRead,
    cacheWrite5m: t.cacheWrite5m + a.cacheWrite5m,
    cacheWrite1h: t.cacheWrite1h + a.cacheWrite1h,
}), { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
/** undefined: not a billable row. null: looks like one but is unusable. */
function toEvent(row) {
    if (row?.type !== "assistant")
        return undefined;
    const message = row.message;
    const usage = message?.usage;
    if (!isRecord(usage))
        return undefined;
    if (message.model === "<synthetic>")
        return undefined;
    const ts = new Date(row.timestamp);
    const id = str(message.id) ?? str(row.uuid);
    const model = str(message.model);
    if (Number.isNaN(ts.getTime()) || id === null || model === null)
        return null;
    const attempts = attemptsOf(usage, model);
    return {
        source: "claude-code",
        eventId: `${id}:${str(row.requestId) ?? ""}`,
        ts,
        sessionId: str(row.sessionId) ?? "unknown",
        model,
        cwd: str(row.cwd) ?? "",
        branch: str(row.gitBranch),
        tokens: sum(attempts),
        attempts,
        usOnly: usage.inference_geo === "us",
        webSearches: num(usage.server_tool_use?.web_search_requests),
    };
}
export function parseTranscript(text) {
    const events = [];
    let malformedLines = 0;
    for (const line of text.split("\n")) {
        // Only assistant rows carry usage; skipping the rest before JSON.parse keeps large histories fast.
        if (!line.includes('"usage"'))
            continue;
        let row;
        try {
            row = JSON.parse(line);
        }
        catch {
            malformedLines++;
            continue;
        }
        const event = toEvent(row);
        if (event === null)
            malformedLines++;
        else if (event !== undefined)
            events.push(event);
    }
    return { events, malformedLines };
}
export const claudeCode = {
    discover,
    parse: (path) => parseTranscript(readFileSync(path, "utf8")),
};
