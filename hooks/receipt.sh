#!/bin/sh
# Claude Code PostToolUse hook for Bash. After a command that pushes or opens a PR, agenttab
# refreshes the receipt on the branch's PR. Claude Code runs it in the background (async in
# hooks.json). It prints nothing except a one-time tip as hook JSON, and always exits 0.
input=$(cat)
# A cheap first filter so most Bash calls never start node; agenttab checks the command exactly.
case $input in
  *push* | *create*) ;;
  *) exit 0 ;;
esac
cli="$(dirname -- "$0")/../dist/cli.js"
if [ -f "$cli" ] && command -v node >/dev/null 2>&1; then
  printf '%s' "$input" | node "$cli" hook 2>/dev/null
fi
exit 0
