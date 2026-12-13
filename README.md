# agenttab

agenttab shows what your AI coding agents cost, by repo, branch and pull request. It reads the logs already on your machine, so there is nothing to set up.

```text
$ npx agenttab
Claude Code spend · Dec 7 – 13, 2026 · by repo

repo        cost  sessions  messages  input  output  cache read  cache hit
acme-web  $18.17         5       261    620    192k       39.7M        98%
api        $0.16         1         1      2     204         17k        47%
agenttab   $0.01         1         1      2     989        9.4k        27%
──────────────────────────────────────────────────────────────────────────
total     $18.34         7       263    624    193k       39.7M        97%

263 API messages · 301 duplicate log rows deduped · API list prices
```

Needs Node 22 or later. Until the npm package is live, run `npx github:vitungq/agenttab` with the same arguments.

## Usage

```sh
npx agenttab                          # last 7 days, by repo
npx agenttab --by branch --prs        # each branch with its pull request (uses gh)
npx agenttab --by model --since 30d
npx agenttab --since 2026-12-01 --repo acme-web --json
npx agenttab card                     # a shareable image of this week's spend
```

`--by` takes `repo`, `branch`, `model`, `day` or `session`. `--since` takes `7d`, `30d`, a date, or `all`. `--verbose` prints which files were read and how many log lines were duplicates or malformed.

## Share card

`agenttab card` writes your week as a 1200x630 SVG, the size X and other sites use for link previews, and a 2400x1260 PNG of it that you can attach to a post.

![agenttab card: this week's Claude Code spend, daily bars, and messages, output tokens, cache hits and top model](docs/card.svg)

It prints the files' paths, a post you can copy, and an X link that opens the post ready to send:

```text
$ npx agenttab card --copy
/Users/you/agenttab-card-2026-12-13.png
/Users/you/agenttab-card-2026-12-13.svg

My Claude Code tab this week: $24.34 across 337 messages, 98% cache hits. What's yours? npx agenttab

Post it: https://x.com/intent/post?text=My%20Claude%20Code%20tab%20this%20week...
Copied the PNG to the clipboard. Paste it into the post.
```

The PNG is a screenshot of the SVG taken by a browser already on your machine, run headless, so agenttab needs no image libraries. It looks for Google Chrome, Chromium, Microsoft Edge, Brave or Arc in the usual install locations. To use a different Chromium-based browser, set `AGENTTAB_BROWSER` to its executable. If it finds none, you still get the SVG and a line saying so. X accepts PNG or JPG but not SVG, so in that case open the SVG in a browser and take a screenshot to attach.

- `--since 30d` or `--since 2026-12-01` changes the window. The card compares cost with the period of the same length before it.
- `--theme light` switches from the dark default.
- `--show-repos` names your three most expensive repos. Without it, the card shows only how many repos you worked in. The card never shows file paths, branches or session ids.
- `--out <path>` writes somewhere other than `./agenttab-card-<date>.svg`. The PNG goes next to it with the same name.
- `--copy` also puts the PNG on the clipboard, so you can paste it straight into X. macOS only.
- `--svg-only` skips the PNG.

## Claude Code plugin

```
/plugin marketplace add vitungq/agenttab
/plugin install agenttab
/agenttab:spend --since 30d
```

On Claude Code 2.1.275 or later, `/plugin install agenttab --marketplace vitungq/agenttab` does both steps. `/agenttab:spend` runs the CLI with your arguments, sums up the top cost drivers in three lines, and points you to `agenttab card` to share the result.

## How it counts

- It reads `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`), subagent transcripts included.
- Claude Code writes one API response as several log rows with the same usage. agenttab counts each response once, keyed on message id and request id. Summing rows naively overcounts by about 2x.
- Git worktrees roll up into their main repo.
- Prices are Anthropic API list prices, kept in [`src/prices.ts`](src/prices.ts). 5-minute and 1-hour cache writes are priced separately, and fast mode costs double. A model missing from the table shows as $0 and is listed under the table rather than guessed.
- On a Pro or Max subscription you don't pay these amounts. Read them as API-equivalent value, which tells you what your plan is worth.

## Privacy

Everything runs locally. agenttab reads log files on your machine and sends nothing anywhere. The one exception is `--prs`, which asks GitHub for pull requests through your own `gh` CLI.
