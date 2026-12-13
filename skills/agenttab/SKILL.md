---
name: agenttab
description: Put an itemized receipt of Claude Code's spend on a pull request, sum receipts into cost per merged PR, or report agent spend by repo, branch, model or day from local logs. Use when the user asks to add a cost or agent receipt to a PR, what a PR or branch cost in agent usage, what merged PRs cost across a team, or what their Claude Code usage costs.
---

# agenttab

Run the command that fits and answer from its output. agenttab reads local Claude Code logs. Only `pr` writes anywhere: the receipt section of a PR description, through the user's `gh`.

```sh
npx -y agenttab@latest pr                   # receipt on the current branch's PR
npx -y agenttab@latest pr --dry-run         # print the receipt, change nothing
npx -y agenttab@latest pr 128 --branch feat/x   # PR #128, counting feat/x's usage
npx -y agenttab@latest team --since 30d     # cost per merged PR from receipts (needs gh)
npx -y agenttab@latest --by branch --prs    # spend per branch with its PR
npx -y agenttab@latest --by model --since 30d
npx -y agenttab@latest card                 # PNG and SVG share card with a ready-to-post line
```

If `npx agenttab` is not found on the registry, use `npx -y github:vitungq/agenttab` with the same arguments.

Receipts follow `git config agenttab.pr` or `AGENTTAB_PR`: `cost` (default), `tokens` (no dollar amounts, for client work) or `off`. If the user wants dollar amounts hidden, set `tokens` instead of editing the receipt by hand.

After `pr`, give the PR number, its link and the receipt line. If it skipped, say why in one line. For reports, summarize in three lines: total and window, the largest cost drivers with their share, and one thing worth acting on. Costs are API list prices, so for subscription users they are API-equivalent value, not a bill.
