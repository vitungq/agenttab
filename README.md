# agenttab

[![npm](https://img.shields.io/npm/v/agenttab)](https://www.npmjs.com/package/agenttab) [![license](https://img.shields.io/npm/l/agenttab)](LICENSE) [![totals match ccusage](https://img.shields.io/badge/totals-match%20ccusage-0b7a75)](docs/accuracy.md)

agenttab puts an itemized receipt of your coding agent's work on every pull request. Reviewers see what Claude Code spent on the branch: cost, messages, tokens, model, cache hits and active time. agenttab reads the logs already on your machine, so there is nothing to set up.

This is how a receipt reads at the bottom of a PR description:

> **Agent tab:** $4.12 · 38 messages · 1.2M tokens · Opus 5.5 · 97% cache hits · 2h 10m active
> <sub>receipt by [agenttab](https://github.com/vitungq/agenttab) · Claude Code at API list prices</sub>
>
> <details><summary>By model</summary>
>
> | Model | Messages | Tokens | Cost | Share |
> | :-- | --: | --: | --: | --: |
> | Opus 5.5 | 31 | 1.1M | $3.86 | 94% |
> | Haiku 5.5 | 7 | 91.1k | $0.26 | 6% |
>
> 2 sessions · Dec 11 – 12, 2026 · 2.1k input, 61k output, 1.1M cache read, 38k cache write tokens
>
> </details>

## Put a receipt on every PR

Install the Claude Code plugin. It needs Node 22 or later and the GitHub CLI, `gh`, logged in.

```
/plugin install agenttab --marketplace vitungq/agenttab
```

On Claude Code before 2.1.275, add the marketplace first: `/plugin marketplace add vitungq/agenttab`, then `/plugin install agenttab`.

After that, each time Claude Code runs `git push` or `gh pr create`, the plugin updates the receipt on that branch's pull request. It runs in the background, prints nothing, and never fails the push. The one exception is the first receipt in a repo, after which it prints one line on how to change what receipts show. Pushes that land while a refresh runs are folded into one more refresh, and a merged or closed PR is left alone.

To post or refresh a receipt yourself, run `/agenttab:receipt` in Claude Code, or `npx agenttab pr` in a terminal.

## Choose what the receipt shows

The git config key `agenttab.pr` sets what a receipt shows. The environment variable `AGENTTAB_PR` overrides it.

| `agenttab.pr` | Receipt |
| --- | --- |
| `cost` | The default. Everything in the example above. |
| `tokens` | Messages, tokens, models, cache hits and active time. No dollar amount appears in the receipt or in its data. Use it for client work. |
| `off` | No receipt. The plugin and `agenttab pr` do nothing. |

```sh
git config agenttab.pr tokens          # this repo
git config --global agenttab.pr off    # every repo
AGENTTAB_PR=cost npx agenttab pr       # this run only
```

## agenttab pr

```sh
npx agenttab pr                   # the current branch's PR
npx agenttab pr 128               # PR #128, counting its head branch
npx agenttab pr --branch feat/x   # the PR for feat/x
npx agenttab pr --dry-run         # print the receipt and change nothing
```



- The receipt sits in the PR description between `<!-- agenttab:start -->` and `<!-- agenttab:end -->`. agenttab replaces that section if it is there and adds it at the end if it is not. The rest of the description stays exactly as it was. agenttab reads the description again just before writing, so an edit made while it read the logs is kept.
- If the receipt is already current, agenttab leaves the PR alone, so running it twice changes nothing.
- If there is no PR, no `gh`, no usage on the branch, or receipts are off, `agenttab pr` prints one line and exits 0.
- A PR number with `--branch` puts that branch's usage on that PR.

## agenttab team

`agenttab team` reads the receipts on a repo's merged PRs and adds them up:

```text
$ npx agenttab team
Agent cost per merged PR · acme-web · last 30 days

11 merged PRs, 9 with an agent receipt (82%)
Per PR: median $3.10 · p90 $16.26 · total $60.80 across 9 PRs with a cost

author  PRs   total  median
dana      3  $34.60   $9.40
sam       3  $23.70   $6.30
lee       3   $2.50   $0.90

Most expensive
#812  $22.10  dana  Move billing to the v2 API
#806  $14.80  sam   Add SSO for enterprise workspaces
#799   $9.40  dana  Rewrite the invoice PDF renderer
#790   $6.30  sam   Add audit log export
#781   $3.10  dana  Paginate the orders table

Cost per merged PR for your whole team, every week: join the waitlist at https://github.com/vitungq/agenttab/discussions/2
```

It reads the newest 200 merged PRs through `gh`. `--since` takes `30d` (the default), `7d`, a date like `2026-12-01`, or `all`. `--repo owner/name` reads a repo other than the current one. Tokens-only receipts count toward coverage but have no cost.

## Spend report

With no command, agenttab reports your spend from the same logs.

```text
$ npx agenttab
Claude Code spend · Dec 7 – 13, 2026 · by repo

repo         cost  sessions  messages  input  output  cache read  cache hit
acme-web   $18.17         5       261    620    192k       39.7M        98%
acme-api    $0.16         1         1      2     204         17k        47%
acme-docs   $0.01         1         1      2     989        9.4k        27%
───────────────────────────────────────────────────────────────────────────
total      $18.34         7       263    624    193k       39.7M        97%

263 API messages · 301 duplicate log rows deduped · API list prices
```

```sh
npx agenttab --by branch --prs        # each branch with its pull request (uses gh)
npx agenttab --by model --since 30d
npx agenttab --since 2026-12-01 --repo acme-web --json
```

`--by` takes `repo`, `branch`, `model`, `day` or `session`. `--since` takes `7d`, `30d`, a date, or `all`. `--verbose` prints which files were read and how many log lines were duplicates or malformed. In Claude Code, `/agenttab:spend` runs the report and names the top cost drivers.

## Share card

`agenttab card` writes your week as a 1200x630 SVG, the size X uses for link previews, and a 2400x1260 PNG of it to attach to a post.

![agenttab card: this week's Claude Code spend, daily bars, and messages, output tokens, cache hits and top model](docs/card.svg)

```text
$ npx agenttab card --copy
/Users/you/agenttab-card-2026-12-13.png
/Users/you/agenttab-card-2026-12-13.svg

My Claude Code tab this week: $24.34 across 337 messages, 98% cache hits. What's yours? npx agenttab

Post it: https://x.com/intent/post?text=My%20Claude%20Code%20tab%20this%20week...
Copied the PNG to the clipboard. Paste it into the post.
```

agenttab takes the PNG with a browser already on your machine, run headless: Google Chrome, Chromium, Microsoft Edge, Brave or Arc. Set `AGENTTAB_BROWSER` to use another Chromium-based browser. Without one, you get the SVG and a line saying so.

- `--since 30d` or `--since 2026-12-01` changes the window. The card compares cost with the period of the same length before it.
- `--theme light` switches from the dark default.
- `--show-repos` names your three most expensive repos. Without it, the card shows only how many repos you worked in.
- `--out <path>` writes somewhere other than `./agenttab-card-<date>.svg`. The PNG goes next to it.
- `--copy` also puts the PNG on the clipboard. macOS only.
- `--svg-only` skips the PNG.

## How agenttab counts

- It reads `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR`), subagent transcripts included. It streams each file line by line, so a large history needs little memory: `--since all` over 2 GB of logs takes about 2 seconds and 220 MB.
- A PR's spend is the Claude Code usage logged in the PR's repo on the PR's head branch. Claude Code records the repo and branch of the directory each session runs in. agenttab skips a PR whose head is the default branch, because usage there belongs to no single PR.
- Claude Code writes one API response as several log rows with the same usage. agenttab counts each response once, keyed on message id and request id. Summing rows naively overcounts by about 2x.
- Git worktrees roll up into their main repo.
- Prices are Anthropic's first-party API list prices, kept in [`src/prices.ts`](src/prices.ts) with the page they come from and the day they were checked. `agenttab prices` prints them. Cache writes, cache reads, the Haiku 5.5 tier over 100,000 prompt tokens, fast mode, US-only inference and web searches are each priced as the pricing page says. A model or fast-mode use the table doesn't list counts as $0 and is named in the report as unpriced, never guessed.
- When a response made several billed calls (a compaction, a refused attempt and the fallback that answered), each call counts once, at the rates of the model that ran it.
- On a Pro or Max subscription you don't pay these amounts. Read them as API-equivalent value.
- Active time adds up the gaps between messages and leaves out any gap longer than 15 minutes.

## Accuracy

On the logs of the machine it was built on, agenttab's tokens and costs match [ccusage](https://github.com/ryoppippi/ccusage) exactly, for every day and model. [docs/accuracy.md](docs/accuracy.md) has the comparison table, the price sources, how deduplication works and the known limitations. `node scripts/crosscheck-ccusage.ts` reruns the comparison on your own logs.

## Prices

`agenttab prices` prints the price table, its source and the day it was checked. `--json` prints it as data.

```text
$ npx agenttab prices
Anthropic API list prices, USD per million tokens
Source: https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-13)

model               input  5m write  1h write  cache read  output            fast in / out  US-only
claude-fable-5-2       $8       $10       $16       $0.20     $40                $16 / $80     1.1x
claude-opus-5-5        $4        $5        $8       $0.20     $20                 $8 / $40     1.1x
claude-sonnet-5-5      $2     $2.50        $4       $0.10     $10                              1.1x
claude-haiku-5-5    $0.10    $0.125     $0.20       $0.01   $0.50                              1.1x
  prompt > 100,000  $0.50    $0.625        $1       $0.05   $2.50                              1.1x
...
```

## Known limitations

- Prices are today's list prices, so usage from before a price change is priced at today's price.
- Usage through Amazon Bedrock or Vertex AI is priced at Anthropic's first-party prices.
- A refused attempt with no output, replaced by a fallback model, is left out: Anthropic bills it only for some refusal categories, and the log doesn't say which.
- Claude Code is the only source so far.

[docs/accuracy.md](docs/accuracy.md) lists every limitation with its reason.

## Receipt data

Each receipt also carries its numbers as JSON in an HTML comment, which GitHub doesn't display:

```html
<!-- agenttab:data {"v":1,"agenttab":"0.3.0","mode":"cost","costUsd":4.1213,"messages":38,"sessions":2,"tokens":{"input":2100,"output":61000,"cacheWrite5m":30000,"cacheWrite1h":8000,"cacheRead":1120000},"cacheHitRate":0.965,"activeMinutes":130,"firstTs":"2026-12-11T15:02:00.000Z","lastTs":"2026-12-12T18:40:00.000Z","models":[{"model":"claude-opus-5-5","messages":31,"tokens":1130000,"share":0.937,"costUsd":3.8613},{"model":"claude-haiku-5-5","messages":7,"tokens":91100,"share":0.063,"costUsd":0.26}]} -->
```

`agenttab team` reads it. `v` is the format version. A `tokens` receipt has no `costUsd` fields, and its shares are of tokens instead of cost. The data never holds file paths, prompts, branch names or session ids.

## Privacy

agenttab reads log files on your machine. A receipt publishes the numbers above, data included, to everyone who can see the PR. agenttab reaches GitHub only through your own `gh`. `agenttab pr` and the plugin read and edit PR descriptions, `agenttab team` lists merged PRs, and `--prs` looks up each branch's PR. Nothing else leaves your machine.
