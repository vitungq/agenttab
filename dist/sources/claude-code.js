import { closeSync, existsSync, openSync, readdirSync, readSync } from "node:fs";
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
/** Lines that can hold usage contain this; the rest are never decoded or parsed. */
const USAGE = Buffer.from('"usage"');
const CHUNK = 1 << 20;
/** Past this a line can't be decoded into one string. Longer lines are counted as malformed and skipped. */
export const MAX_LINE = 256 * 1024 * 1024;
/**
 * Streams a file's lines without holding more than one line in memory, yielding only the lines that
 * contain every needle (decoded as UTF-8), and null for each line too long to decode.
 */
export function* matchingLines(path, needles, chunkSize = CHUNK, maxLine = MAX_LINE) {
    const fd = openSync(path, "r");
    try {
        const chunk = Buffer.allocUnsafe(chunkSize);
        let pieces = [];
        let length = 0;
        let oversize = false;
        const finish = (line) => {
            if (oversize)
                return null;
            return needles.every((needle) => line.includes(needle)) ? line.toString("utf8") : undefined;
        };
        for (let n = readSync(fd, chunk, 0, chunkSize, null); n > 0; n = readSync(fd, chunk, 0, chunkSize, null)) {
            const view = chunk.subarray(0, n);
            let from = 0;
            for (let newline = view.indexOf(10, from); newline !== -1; newline = view.indexOf(10, from)) {
                const tail = view.subarray(from, newline);
                const line = pieces.length === 0 ? tail : Buffer.concat([...pieces, tail]);
                const out = finish(line);
                if (out !== undefined)
                    yield out;
                pieces = [];
                length = 0;
                oversize = false;
                from = newline + 1;
            }
            if (from < n && !oversize) {
                length += n - from;
                if (length > maxLine) {
                    oversize = true;
                    pieces = [];
                }
                else {
                    pieces.push(Buffer.from(view.subarray(from)));
                }
            }
        }
        if (pieces.length > 0 || oversize) {
            const out = finish(Buffer.concat(pieces));
            if (out !== undefined)
                yield out;
        }
    }
    finally {
        closeSync(fd);
    }
}
/** Events from transcript lines, keeping only `branch` when given. null stands for a line too long to read. */
function parseLines(lines, branch) {
    const events = [];
    let malformedLines = 0;
    for (const line of lines) {
        if (line === null) {
            malformedLines++;
            continue;
        }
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
        else if (event !== undefined && (branch === undefined || event.branch === branch))
            events.push(event);
    }
    return { events, malformedLines };
}
export const parseTranscript = (text, branch) => parseLines(text.split("\n"), branch);
export const claudeCode = {
    discover,
    // Claude Code writes rows with JSON.stringify, so a row on `branch` holds the branch's JSON string verbatim.
    parse: (path, branch) => parseLines(matchingLines(path, branch === undefined ? [USAGE] : [USAGE, Buffer.from(JSON.stringify(branch))]), branch),
};
