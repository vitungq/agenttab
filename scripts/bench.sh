#!/bin/sh
# Times agenttab on a synthetic log tree from scripts/gen-logs.ts: wall seconds and peak RSS per run.
# Usage: scripts/bench.sh <agenttab dir holding dist/ and hooks/> <gen-logs out dir> [runs]
# Needs /usr/bin/time (macOS -l or GNU -v). gh is faked, so nothing reaches GitHub.
set -eu
app=$(cd "$1" && pwd)
logs=$(cd "$2" && pwd)
runs=${3:-5}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

repo="$logs/repos/repo-0"
git -C "$repo" checkout -q -B feat/login 2>/dev/null || git -C "$repo" symbolic-ref HEAD refs/heads/feat/login

mkdir -p "$work/bin"
cat > "$work/bin/gh" <<'EOF'
#!/bin/sh
echo "$1 $2" >> "$GH_LOG"
case "$1 $2" in
  "pr view") printf '{"number":1,"url":"https://example.com/1","body":"Body.","headRefName":"feat/login","state":"OPEN"}\n' ;;
  "pr edit") cat > /dev/null ;;
  "repo view") echo trunk ;;
esac
EOF
chmod +x "$work/bin/gh"
export PATH="$work/bin:$PATH" CLAUDE_CONFIG_DIR="$logs/claude" AGENTTAB_PR=cost GH_LOG="$work/gh.log"

if /usr/bin/time -l true 2>/dev/null; then flag=-l; else flag=-v; fi

# Prints "<seconds> <peak MB>" for one run of the command in "$@".
measure() {
  /usr/bin/time $flag "$@" > /dev/null 2> "$work/time" || true
  awk '
    / real / { secs = $1 }                                  # macOS: "  1.23 real ..."
    /maximum resident set size/ { rss = $1 / 1048576 }      # macOS bytes
    /Elapsed \(wall clock\)/ { n = split($NF, t, ":"); secs = t[n] + 60 * t[n - 1] }
    /Maximum resident set size/ { rss = $NF / 1024 }        # GNU kbytes
    END { printf "%.2f %.0f\n", secs, rss }
  ' "$work/time"
}

hook_input="{\"hook_event_name\":\"PostToolUse\",\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"git push\"},\"cwd\":\"$repo\"}"
printf '%s' "$hook_input" > "$work/hook.json"

case_run() {
  case $1 in
    report) measure node "$app/dist/cli.js" ;;
    all) measure node "$app/dist/cli.js" --since all ;;
    dryrun) (cd "$repo" && measure node "$app/dist/cli.js" pr --dry-run) ;;
    hook) measure sh -c "sh '$app/hooks/receipt.sh' < '$work/hook.json'" ;;
  esac
}

for name in report all dryrun hook; do
  results=""
  i=0
  while [ $i -lt "$runs" ]; do
    results="$results$(case_run $name)
"
    i=$((i + 1))
  done
  printf '%s' "$results" | sort -n | awk -v name="$name" '
    { s[NR] = $1; if ($2 > rss) rss = $2 }
    END { printf "%-7s median %.2fs  range %.2f-%.2fs  peak RSS %d MB  (%d runs)\n", name, s[int((NR + 1) / 2)], s[1], s[NR], rss, NR }'
done

# Five pushes at once: total wall time, and how many receipt refreshes (one gh repo view each) they made.
: > "$GH_LOG"
start=$(date +%s)
for i in 1 2 3 4 5; do sh "$app/hooks/receipt.sh" < "$work/hook.json" > /dev/null & done
wait
echo "5 concurrent hooks: $(( $(date +%s) - start ))s wall, $(grep -c 'repo view' "$GH_LOG") receipt refreshes"
