import { headlineUsd, intFormat, percent, type CardData } from "./card.ts";
import { compact } from "./render.ts";

export type Theme = "dark" | "light";

export interface CardOptions {
  theme: Theme;
  /** Repo names are private by default; without this the card shows only how many there were. */
  showRepos: boolean;
}

interface Palette {
  bg: string;
  glow: string;
  glowOpacity: number;
  text: string;
  muted: string;
  faint: string;
  rule: string;
  accent: string;
  pill: string;
}

const PALETTES: Record<Theme, Palette> = {
  dark: {
    bg: "#100f0e",
    glow: "#ff7a3d",
    glowOpacity: 0.16,
    text: "#f5f3f0",
    muted: "#a8a29e",
    faint: "#6b6560",
    rule: "#2a2725",
    accent: "#ff7a3d",
    pill: "#1c1a18",
  },
  light: {
    bg: "#faf8f5",
    glow: "#ff7a3d",
    glowOpacity: 0.12,
    text: "#1c1917",
    muted: "#57534e",
    faint: "#a8a29e",
    rule: "#e7e2dc",
    accent: "#e8590c",
    pill: "#f1ece6",
  },
};

export const isTheme = (value: string): value is Theme => Object.hasOwn(PALETTES, value);

const W = 1200;
const H = 630;
const PAD = 72;
const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Roboto, 'Helvetica Neue', Arial, sans-serif";
const MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

const LABEL_Y = 82;
const HERO_Y = 228;
const HERO_MAX = 132;
const HERO_MAX_WIDTH = 560;
const META_Y = 284;
const META_LINE = 40;
const TILES_RULE_Y = 382;
const TILE_LABEL_Y = 424;
const TILE_VALUE_Y = 472;
const FOOTER_Y = 560;
/** The peak label sits on the hero's cap height and the day labels on the repo line. */
const CHART = { x0: 680, x1: W - PAD, top: 146, base: 290, labelY: META_Y + META_LINE } as const;
const MAX_BAR = 28;

const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/g, (ch) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot", "'": "apos" }[ch]};`);

const round = (n: number): number => Math.round(n * 100) / 100;

type Weight = "regular" | "semibold";

/** Advance width of system-sans text in px, from Arial and Helvetica, the widest faces in the stack. */
function textWidth(text: string, size: number, weight: Weight = "regular"): number {
  const semibold = weight === "semibold";
  let em = 0;
  for (const ch of text) {
    if (/[0-9$#?]/.test(ch)) em += 0.56;
    else if (/[&<>=+~]/.test(ch)) em += 0.62;
    else if (/[.,:;'!|ijlft()\s·]/.test(ch)) em += semibold ? 0.3 : 0.28;
    else if (/[MWmw@%]/.test(ch)) em += 0.9;
    else if (/[A-Z]/.test(ch)) em += 0.69;
    else em += semibold ? 0.54 : 0.5;
  }
  return em * size;
}

/** Whole dollars from $100 up, where cents are noise in a secondary figure. */
const shortUsd = (n: number): string => (n >= 100 ? `$${intFormat.format(Math.round(n))}` : headlineUsd(n));

/** Splits `width` between texts: short ones keep their natural width and long ones share what is left. */
function shareWidth(widths: readonly number[], width: number): number[] {
  const caps = widths.map(() => 0);
  let left = width;
  const order = widths.map((w, i) => [w, i] as const).sort((a, b) => a[0] - b[0]);
  order.forEach(([w, i], k) => {
    caps[i] = Math.min(w, left / (order.length - k));
    left -= caps[i]!;
  });
  return caps;
}

function fit(text: string, size: number, maxWidth: number, weight: Weight = "regular"): string {
  if (textWidth(text, size, weight) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}…`, size, weight) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

const parseDay = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
};
const dayFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });

/** "claude-opus-5-5-20260101" -> "Opus 5.5". Ids in another shape pass through unchanged. */
export function modelName(id: string): string {
  const match = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id);
  if (!match) return id;
  const family = match[1]!;
  return `${family[0]!.toUpperCase()}${family.slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ""}`;
}

function changeLine(change: number, days: number): { up: boolean; strong: string; rest: string } {
  const versus = days === 7 ? "last week" : `the previous ${days} days`;
  const times = change + 1;
  if (times >= 2) return { up: true, strong: `${times >= 10 ? Math.round(times) : times.toFixed(1).replace(/\.0$/, "")}×`, rest: versus };
  if (Math.abs(change) < 0.005) return { up: true, strong: "Flat", rest: `vs ${versus}` };
  return { up: change > 0, strong: percent(Math.abs(change)), rest: `vs ${versus}` };
}

function bar(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${round(x)} ${round(y + h)}V${round(y + r)}A${round(r)} ${round(r)} 0 0 1 ${round(x + r)} ${round(y)}H${round(x + w - r)}A${round(r)} ${round(r)} 0 0 1 ${round(x + w)} ${round(y + r)}V${round(y + h)}Z`;
}

function chart(data: CardData, p: Palette): string[] {
  const { x0, x1, top, base, labelY } = CHART;
  const n = data.daily.length;
  // One bar is not a chart; the headline already says it.
  if (n < 2) return [];
  const slot = (x1 - x0) / n;
  const barW = Math.min(MAX_BAR, Math.max(1, slot - Math.max(2, slot * 0.35)));
  const max = Math.max(...data.daily.map((d) => d.costUsd));
  const plot = base - top;
  const out: string[] = [];

  let peak = -1;
  data.daily.forEach((d, i) => {
    // A day without usage draws nothing over the baseline; its day label still marks it.
    if (d.costUsd <= 0) return;
    const h = Math.max(4, (d.costUsd / max) * plot);
    out.push(`<path d="${bar(x0 + slot * (i + 0.5) - barW / 2, base - h, barW, h)}" fill="${p.accent}"/>`);
    if (peak < 0 && d.costUsd === max) peak = i;
  });
  out.push(`<rect x="${x0}" y="${base}" width="${x1 - x0}" height="1" fill="${p.rule}"/>`);

  if (peak >= 0) {
    const label = shortUsd(max);
    const half = textWidth(label, 20) / 2;
    const cx = Math.min(Math.max(x0 + slot * (peak + 0.5), x0 + half), x1 - half);
    out.push(`<text x="${round(cx)}" y="${top - 14}" font-size="20" fill="${p.muted}" text-anchor="middle" class="num">${label}</text>`);
  }

  if (n <= 7) {
    const weekday = dayFormat({ weekday: "short" });
    data.daily.forEach((d, i) => {
      const cx = x0 + slot * (i + 0.5);
      out.push(`<text x="${round(cx)}" y="${labelY}" font-size="20" fill="${p.faint}" text-anchor="middle">${weekday.format(parseDay(d.day))}</text>`);
    });
  } else {
    const short = dayFormat({ month: "short", day: "numeric" });
    out.push(`<text x="${x0}" y="${labelY}" font-size="20" fill="${p.faint}">${short.format(parseDay(data.period.first))}</text>`);
    out.push(`<text x="${x1}" y="${labelY}" font-size="20" fill="${p.faint}" text-anchor="end">${short.format(parseDay(data.period.last))}</text>`);
  }
  return out;
}

function meta(data: CardData, p: Palette, showRepos: boolean): string[] {
  const out: string[] = [];
  if (data.change !== null) {
    const { up, strong, rest } = changeLine(data.change, data.period.days);
    const y = META_Y;
    const tri = up ? `M${PAD} ${y - 4}l8 -13l8 13Z` : `M${PAD} ${y - 17}l8 13l8 -13Z`;
    out.push(`<path d="${tri}" fill="${p.text}"/>`);
    out.push(
      `<text x="${PAD + 26}" y="${y}" font-size="26"><tspan fill="${p.text}" font-weight="600">${strong}</tspan><tspan fill="${p.muted}"> ${rest}</tspan></text>`,
    );
  }
  if (data.repoCount === 0) return out;
  const y = data.change === null ? META_Y : META_Y + META_LINE;
  if (!showRepos) {
    const repos = `${data.repoCount} ${data.repoCount === 1 ? "repo" : "repos"}`;
    out.push(`<text x="${PAD}" y="${y}" font-size="26" fill="${p.muted}">Across ${repos}</text>`);
    return out;
  }
  const costs = data.topRepos.map((r) => shortUsd(r.costUsd));
  const fixed = costs.reduce((sum, c) => sum + textWidth(` ${c}`, 24), 0) + textWidth(" · ", 24) * (costs.length - 1);
  const caps = shareWidth(
    data.topRepos.map((r) => textWidth(r.name, 24)),
    CHART.x0 - 32 - PAD - fixed,
  );
  const parts = data.topRepos.map(
    (r, i) => `<tspan fill="${p.text}">${escapeXml(fit(r.name, 24, caps[i]!))}</tspan><tspan fill="${p.muted}"> ${costs[i]}</tspan>`,
  );
  out.push(`<text x="${PAD}" y="${y}" font-size="24">${parts.join(`<tspan fill="${p.faint}"> · </tspan>`)}</text>`);
  return out;
}

function tiles(data: CardData, p: Palette): string[] {
  const items: [string, string][] = [
    ["Messages", intFormat.format(data.messages)],
    ["Output tokens", compact(data.outputTokens)],
    ["Cache hits", percent(data.cacheHitRate)],
    ["Top model", data.topModel === null ? "–" : modelName(data.topModel)],
  ];
  const width = (W - 2 * PAD) / items.length;
  const out = [`<rect x="${PAD}" y="${TILES_RULE_Y}" width="${W - 2 * PAD}" height="1" fill="${p.rule}"/>`];
  items.forEach(([label, value], i) => {
    const x = PAD + width * i;
    out.push(`<text x="${x}" y="${TILE_LABEL_Y}" font-size="22" fill="${p.muted}">${label}</text>`);
    out.push(
      `<text x="${x}" y="${TILE_VALUE_Y}" font-size="44" font-weight="600" fill="${p.text}" letter-spacing="-0.5">${escapeXml(fit(value, 44, width - 24, "semibold"))}</text>`,
    );
  });
  return out;
}

function footer(p: Palette): string[] {
  const y = FOOTER_Y;
  const mark = [
    `<rect x="${PAD}" y="${y - 21}" width="26" height="26" rx="7" fill="${p.accent}"/>`,
    `<rect x="${PAD + 6}" y="${y - 7}" width="3.5" height="6" rx="1" fill="${p.bg}"/>`,
    `<rect x="${PAD + 11.25}" y="${y - 11}" width="3.5" height="10" rx="1" fill="${p.bg}"/>`,
    `<rect x="${PAD + 16.5}" y="${y - 15}" width="3.5" height="14" rx="1" fill="${p.bg}"/>`,
  ];
  const cta = "npx agenttab";
  const pillW = cta.length * 0.6 * 22 + 36;
  const pillX = W - PAD - pillW;
  return [
    ...mark,
    `<text x="${PAD + 38}" y="${y}" font-size="24" font-weight="600" fill="${p.text}" letter-spacing="-0.3">agenttab</text>`,
    `<text x="${round(pillX - 18)}" y="${y}" font-size="22" fill="${p.muted}" text-anchor="end">What’s yours?</text>`,
    `<rect x="${round(pillX)}" y="${y - 30}" width="${round(pillW)}" height="42" rx="21" fill="${p.pill}" stroke="${p.rule}"/>`,
    `<text x="${round(pillX + pillW / 2)}" y="${y - 1}" font-size="22" font-family="${MONO}" fill="${p.text}" text-anchor="middle">${cta}</text>`,
  ];
}

export function renderCardSvg(data: CardData, { theme, showRepos }: CardOptions): string {
  const p = PALETTES[theme];
  const range = dayFormat({ month: "short", day: "numeric" }).formatRange(parseDay(data.period.first), parseDay(data.period.last));
  const cost = headlineUsd(data.costUsd);
  const heroSize = Math.min(HERO_MAX, Math.floor(HERO_MAX_WIDTH / (textWidth(cost.slice(1), 1, "semibold") * 1.04 + 0.4)));
  const title = `Claude Code spend, ${range}: ${cost} API-equivalent`;

  const body = [
    `<rect width="${W}" height="${H}" fill="${p.bg}"/>`,
    `<rect width="${W}" height="${H}" fill="url(#glow)"/>`,
    `<text x="${PAD}" y="${LABEL_Y}" font-size="26"><tspan fill="${p.text}" font-weight="600">Claude Code</tspan><tspan fill="${p.muted}"> · API-equivalent · ${range}</tspan></text>`,
    `<text x="${PAD}" y="${HERO_Y}" font-size="${heroSize}" font-weight="700" fill="${p.text}" letter-spacing="${round(-heroSize * 0.025)}"><tspan fill="${p.muted}" font-size="${round(heroSize * 0.56)}" font-weight="600" dy="${round(-heroSize * 0.31)}">$</tspan><tspan dx="${round(heroSize * 0.03)}" dy="${round(heroSize * 0.31)}">${cost.slice(1)}</tspan></text>`,
    ...meta(data, p, showRepos),
    ...chart(data, p),
    ...tiles(data, p),
    ...footer(p),
  ];

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${SANS}" role="img" aria-label="${escapeXml(title)}">
<title>${escapeXml(title)}</title>
<style>.num{font-variant-numeric:tabular-nums}</style>
<defs><radialGradient id="glow" cx="0.8" cy="0.2" r="0.75"><stop offset="0" stop-color="${p.glow}" stop-opacity="${p.glowOpacity}"/><stop offset="1" stop-color="${p.glow}" stop-opacity="0"/></radialGradient></defs>
${body.join("\n")}
</svg>
`;
}
