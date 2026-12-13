import { execFile } from "node:child_process";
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
