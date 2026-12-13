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
/** undefined: not a billable row. null: looks like one but is unusable. */
function toEvent(row) {
    if (row?.type !== "assistant")
        return undefined;
    const message = row.message;
    const usage = message?.usage;
    if (!usage || typeof usage !== "object")
        return undefined;
    if (message.model === "<synthetic>")
        return undefined;
    const ts = new Date(row.timestamp);
    const id = str(message.id) ?? str(row.uuid);
    const model = str(message.model);
    if (Number.isNaN(ts.getTime()) || id === null || model === null)
        return null;
    const breakdown = usage.cache_creation;
    const hasBreakdown = breakdown && typeof breakdown === "object";
    return {
        source: "claude-code",
        eventId: `${id}:${str(row.requestId) ?? ""}`,
        ts,
        sessionId: str(row.sessionId) ?? "unknown",
        model,
        cwd: str(row.cwd) ?? "",
        branch: str(row.gitBranch),
        tokens: {
            input: num(usage.input_tokens),
            output: num(usage.output_tokens),
            cacheRead: num(usage.cache_read_input_tokens),
            cacheWrite5m: hasBreakdown ? num(breakdown.ephemeral_5m_input_tokens) : num(usage.cache_creation_input_tokens),
            cacheWrite1h: hasBreakdown ? num(breakdown.ephemeral_1h_input_tokens) : 0,
        },
        speed: usage.speed === "fast" ? "fast" : "standard",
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
