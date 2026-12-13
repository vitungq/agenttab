---
description: Show what your coding agents cost by repo, branch or model, and name the top cost drivers
argument-hint: "[--by repo|branch|model|day|session] [--since 30d] [--prs]"
allowed-tools: Bash(test:*), Bash(node:*), Bash(npx:*)
---

## agenttab report

!`if test -f "${CLAUDE_PLUGIN_ROOT}/dist/cli.js"; then node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" $ARGUMENTS; else npx -y agenttab@latest $ARGUMENTS; fi`

## Your task

Summarize the report above in three lines, with no table and no preamble:

1. Total cost and the window it covers.
2. The largest cost drivers, each with its dollar amount and share of the total.
3. One observation worth acting on, such as a low cache hit rate, an expensive model on a small task, or unpriced models.

Then add a fourth line that suggests `npx agenttab card`, which writes the same spend as a PNG ready to attach to a post on X. On macOS, suggest adding `--copy`, which puts the PNG on the clipboard to paste. Pass the same `--since` if the user gave one.

Costs are API list prices, so for Pro or Max subscribers they are API-equivalent value, not a bill. If the report shows an error instead of a table, say what failed in one line.
