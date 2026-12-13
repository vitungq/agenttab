import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface PullRequest {
  number: number;
  title: string;
  url: string;
}

export interface BranchRef {
  root: string;
  branch: string;
}

const CONCURRENCY = 6;

async function lookup({ root, branch }: BranchRef): Promise<PullRequest | null> {
  try {
    const { stdout } = await run(
      "gh",
      ["pr", "list", "--state", "all", "--head", branch, "--limit", "1", "--json", "number,title,url"],
      { cwd: root, timeout: 15_000 },
    );
    const [pr] = JSON.parse(stdout) as PullRequest[];
    return pr ?? null;
  } catch {
    return null;
  }
}

/** Newest PR per branch via the gh CLI. Missing gh, no auth, or a non-GitHub remote all yield no entry. */
export async function findPullRequests(branches: Map<string, BranchRef>): Promise<Map<string, PullRequest>> {
  const queue = [...branches];
  const found = new Map<string, PullRequest>();
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const pr = await lookup(next[1]);
      if (pr) found.set(next[0], pr);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return found;
}
