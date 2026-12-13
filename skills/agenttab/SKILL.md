---
name: agenttab
description: Report what AI coding agents cost, by repo, branch, model, day or pull request, from local Claude Code logs, and make a shareable spend card. Use when the user asks what their agent or Claude Code usage costs, which repo or branch is burning tokens, their cache hit rate, or wants to share their weekly spend.
---

# agenttab

Run the report and answer from its output. Everything runs locally; nothing leaves the machine.

```sh
npx -y agenttab@latest                      # last 7 days, by repo
npx -y agenttab@latest --by branch --prs    # with each branch's pull request (needs gh)
npx -y agenttab@latest --by model --since 30d
npx -y agenttab@latest --json               # machine-readable
npx -y agenttab@latest card                 # PNG + SVG share card and a ready-to-post line
```

If `npx agenttab` is not found on the registry, use `npx -y github:vitungq/agenttab` with the same arguments.

Summarize in three lines: total and window, the largest cost drivers with their share, and one thing worth acting on (low cache hit rate, an expensive model on small work, unpriced models). Costs are API list prices, so for subscription users they are API-equivalent value, not a bill.
