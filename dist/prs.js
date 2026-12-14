import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const CONCURRENCY = 6;
async function lookup({ root, branch }) {
    try {
        const { stdout } = await run("gh", ["pr", "list", "--state", "all", "--head", branch, "--limit", "1", "--json", "number,title,url"], { cwd: root, timeout: 15_000 });
        const [pr] = JSON.parse(stdout);
        return pr ?? null;
    }
    catch {
        return null;
    }
}
/** Newest PR per branch via the gh CLI. Missing gh, no auth, or a non-GitHub remote all yield no entry. */
export async function findPullRequests(branches) {
    const queue = [...branches];
    const found = new Map();
    const worker = async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
            const pr = await lookup(next[1]);
            if (pr)
                found.set(next[0], pr);
        }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return found;
}
/** gh is not installed (or not on PATH). */
export class GhMissing extends Error {
    constructor() {
        super("this needs the GitHub CLI. Install gh from https://cli.github.com.");
    }
}
function gh(cwd, args, input) {
    try {
        return execFileSync("gh", args, {
            cwd,
            encoding: "utf8",
            stdio: "pipe",
            timeout: 20_000,
            ...(input !== undefined && { input }),
        });
    }
    catch (error) {
        if (error.code === "ENOENT")
            throw new GhMissing();
        const stderr = String(error.stderr ?? "").trim();
        throw new Error(`gh ${args.slice(0, 2).join(" ")} failed: ${stderr.split("\n")[0] || error.message}`);
    }
}
const NO_PR = /no pull requests found|could not resolve to a pullrequest/i;
/** The PR `selector` names (a number or branch), or the current branch's PR when omitted. null when there is none. */
export function viewPullRequest(cwd, selector) {
    const args = ["pr", "view", ...(selector === undefined ? [] : [selector]), "--json", "number,url,body,headRefName,state"];
    try {
        const pr = JSON.parse(gh(cwd, args));
        return { ...pr, body: pr.body ?? "" };
    }
    catch (error) {
        if (error instanceof Error && NO_PR.test(error.message))
            return null;
        throw error;
    }
}
export function editPullRequestBody(cwd, number, body) {
    gh(cwd, ["pr", "edit", String(number), "--body-file", "-"], body);
}
export function defaultBranch(cwd) {
    return gh(cwd, ["repo", "view", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]).trim();
}
export const MERGED_LIMIT = 200;
/** The newest merged PRs of the current repo, or of `repo` (owner/name). */
export function listMergedPullRequests(cwd, repo) {
    const out = gh(cwd, [
        "pr",
        "list",
        "--state",
        "merged",
        "--json",
        "number,title,body,mergedAt,author",
        "--limit",
        String(MERGED_LIMIT),
        ...(repo === undefined ? [] : ["--repo", repo]),
    ]);
    const rows = JSON.parse(out);
    return rows.map((row) => ({
        number: row.number,
        title: row.title,
        author: row.author?.login ?? "(unknown)",
        mergedAt: new Date(row.mergedAt),
        body: row.body ?? "",
    }));
}
