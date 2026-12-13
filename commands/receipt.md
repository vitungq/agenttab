---
description: Put an itemized receipt of this branch's agent usage on its pull request
argument-hint: "[<pr number>] [--branch <name>] [--dry-run]"
allowed-tools: Bash(test:*), Bash(node:*), Bash(npx:*)
---

## agenttab pr

!`if test -f "${CLAUDE_PLUGIN_ROOT}/dist/cli.js"; then node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" pr $ARGUMENTS 2>&1; else npx -y agenttab@latest pr $ARGUMENTS 2>&1; fi`

## Your task

Report the result above in one or two lines, with no preamble.

- If agenttab put or refreshed a receipt, give the PR number, its link, and the receipt line as printed.
- If it printed a receipt section (a dry run), show the receipt line and say nothing was changed on GitHub.
- If it skipped (no pull request, no usage on the branch, receipts off, gh missing), say why and what would fix it.
- If it printed a tip about `git config agenttab.pr`, repeat it.

Costs are API list prices, so for Pro or Max subscribers they are API-equivalent value, not a bill.
