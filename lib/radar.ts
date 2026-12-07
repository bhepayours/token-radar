// Token Launch Radar — the scoring model.
//
// One sealed snapshot in, one ranked board out. The board ranks protocols that
// record no token yet: the watchlist from the snapshot is the floor, and the
// radar adds the early pre-token protocols below it. Protocols whose token
// already trades are never ranked; they are listed apart, at the market's own
// values, so the board never mixes a launch that may come with one that came.
//
// The implied value is the entry's own claim, built only from the snapshot's
// own figures for each protocol — its TVL, its seven-day TVL change, how long
// DefiLlama has tracked it, and how many chains it runs on. No protocol name
// is ever special-cased: the same arithmetic scores every row.
//
//   base      = tvl_usd * 0.32
//               A launched protocol's token often trades at a fully diluted
//               value near a fraction of its TVL; the model takes the low end
//               of that band, 32 cents per dollar of TVL, and says so.
//   growth    = clamp(change_7d, -50, +150) per cent
//   growthMul = 1 + growth * 0.006
//               A protocol gaining TVL week over week is worth more than a
//               still one of the same size; a shrinking one is worth less.
//   ageMul    = 0.55 + min(age_days, 1460) / 1460 * 0.45
//               Four years of running with no token is the full maturity
//               credit; a protocol tracked for fewer days earns a share of it.
//               A protocol with no listed date is scored at 300 days.
//   reachMul  = 1 + min(chains - 1, 6) * 0.05
//               Each extra chain the protocol runs on adds reach, capped at
//               six extra chains.
//   implied   = max(1, round(base * growthMul * ageMul * reachMul))
//
// The risk score (0-100, higher is riskier) is a second read of the same
// figures: wild seven-day swings, youth, a single chain, a leveraged or
// derivatives category, and a small TVL all push it up. It is a warning
// light, not a prediction.

/** One protocol exactly as the sealed snapshot carries it. */
export interface SnapProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapProtocol[];
  watchlist: string[];
}

/** The model's constants, printed on the dashboard so a reader can check them. */
export interface ModelParams {
  tvl_multiple: number;
  growth_weight: number;
  growth_low: number;
  growth_high: number;
  maturity_floor: number;
  maturity_span_days: number;
  unknown_age_days: number;
  reach_per_chain: number;
  reach_chain_cap: number;
}

export const MODEL: ModelParams = {
  tvl_multiple: 0.32,
  growth_weight: 0.6,
  growth_low: -50,
  growth_high: 150,
  maturity_floor: 0.55,
  maturity_span_days: 1460,
  unknown_age_days: 300,
  reach_per_chain: 0.05,
  reach_chain_cap: 6,
};

/** The model's version label, shown on the dashboard. */
export const MODEL_VERSION = 'radar-2';

/** How many early pre-token protocols the board adds past the watchlist. */
export const EARLY_LIMIT = 260;

/** How many live-token protocols the "already trading" view carries. */
export const LIVE_LIMIT = 24;

/** One farm step: what to do, what it costs, how long it takes. */
export interface FarmStep {
  action: string;
  cost: string;
  time: string;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  risk_score: number;
  risk_band: 'Low' | 'Medium' | 'High';
  model: {
    tvl_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    reach_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact row: the board minus the farm plan's full text. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  risk_score: number;
  risk_band: 'Low' | 'Medium' | 'High';
  growth_multiplier: number;
  maturity_multiplier: number;
  reach_multiplier: number;
  farm_steps: string[];
}

/** A protocol whose token already trades: shown at the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard page needs to render. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelParams;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  watchlistSlugs: string[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** A snapshot that is not shaped the way this model scores it. */
export class SnapshotProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotProblem';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, or `fallback` when the value is missing or not finite. */
function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `listed` to `asOf`, never below zero; null when a date is missing or bad. */
export function daysTracked(asOf: string, listed: string | null): number | null {
  if (listed === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listed}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** The four multipliers and the implied value for one protocol. */
export function scoreProtocol(
  p: SnapProtocol,
  asOf: string,
  model: ModelParams,
): { implied: number; growthPct: number; growthMul: number; ageMul: number; reachMul: number; age: number | null } {
  const age = daysTracked(asOf, p.listed_at);
  const rawGrowth = asNumber(p.change_7d, 0);
  const growthPct = Math.min(model.growth_high, Math.max(model.growth_low, rawGrowth));
  const growthMul = 1 + (growthPct / 100) * model.growth_weight;
  const scoredAge = age ?? model.unknown_age_days;
  const ageMul =
    model.maturity_floor +
    (Math.min(Math.max(scoredAge, 0), model.maturity_span_days) / model.maturity_span_days) * (1 - model.maturity_floor);
  const extraChains = Math.min(Math.max(p.chains.length - 1, 0), model.reach_chain_cap);
  const reachMul = 1 + extraChains * model.reach_per_chain;
  const implied = Math.max(1, Math.round(p.tvl_usd * model.tvl_multiple * growthMul * ageMul * reachMul));
  return { implied, growthPct, growthMul, ageMul, reachMul, age };
}

/**
 * The risk score, 0 to 100. It reads only the snapshot's own figures:
 * a wild seven-day swing, a short track record, a single chain, a leveraged
 * or derivatives category, and a small TVL each add points.
 */
export function riskScore(p: SnapProtocol, age: number | null): number {
  let points = 0;
  const swing = Math.abs(asNumber(p.change_7d, 10));
  points += (Math.min(swing, 60) / 60) * 40;
  if (age === null) points += 25;
  else if (age < 90) points += 25;
  else if (age < 365) points += 15;
  else if (age < 730) points += 8;
  if (p.chains.length <= 1) points += 15;
  else if (p.chains.length === 2) points += 5;
  const kind = (p.category ?? '').toLowerCase();
  if (kind.includes('leveraged') || kind.includes('derivative') || kind.includes('perpetual') || kind.includes('options')) points += 10;
  else if (kind.includes('lend') || kind.includes('cdp') || kind.includes('collateral')) points += 5;
  if (p.tvl_usd < 10_000_000) points += 10;
  else if (p.tvl_usd < 50_000_000) points += 5;
  return Math.min(97, Math.max(5, Math.round(points)));
}

/** The risk band a score falls in. */
export function riskBand(score: number): 'Low' | 'Medium' | 'High' {
  if (score < 35) return 'Low';
  if (score <= 60) return 'Medium';
  return 'High';
}

/** A name ending in a release marker is a versioned pool of another protocol. */
const VERSION_MARKER = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word that marks a wrapped or staked product of a token that trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchange names a protocol must not begin with. */
const EXCHANGE_START = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
/** Categories that are a wrapped, staked or bridged product, not a fresh launch. */
const PRODUCT_CATEGORY = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** Whether the snapshot records no token for this protocol. */
export function recordsNoToken(p: SnapProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: it records no token, and it
 * is not an exchange, a versioned pool, or a wrapped, staked or bridged
 * product of a token that already trades.
 */
export function canRank(p: SnapProtocol): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORY.has(p.category)) return false;
  if (VERSION_MARKER.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_START.test(p.name)) return false;
  return true;
}

/** A protocol by slug, for the watchlist lookup. */
function indexBySlug(protocols: SnapProtocol[]): Map<string, SnapProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** One farm step as a single string: the action, then its cost and its time. */
export function stepLine(step: FarmStep): string {
  let line = `${step.action} Cost: ${step.cost}. Time: ${step.time}.`;
  if (line.length > 600) line = `${line.slice(0, 596)}...`;
  if (line.length < 20) line = `${line} Keep the position open and check the protocol's own page for points.`;
  return line;
}

/** The first chain a protocol names, or a neutral phrase when it names none. */
function firstChain(p: SnapProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The capital one farm position needs, from the protocol's own TVL. */
function stakeSize(p: SnapProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 300;
  if (p.tvl_usd >= 1_000_000_000) return 200;
  if (p.tvl_usd >= 100_000_000) return 120;
  return 60;
}

/** How long to hold, from the protocol's age: younger protocols need longer. */
function holdWindow(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 30;
}

/** The category's core farming action, in words a reader can follow. */
function coreAction(p: SnapProtocol, stake: number, chain: string): string {
  const kind = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (kind.includes('lend') || kind.includes('cdp') || kind.includes('collateral')) {
    return `Lend $${stake} of USDC on ${name} on ${chain}, borrow a small amount against it, and keep both sides open.`;
  }
  if (kind.includes('dex') || kind.includes('yield aggregator') || kind.includes('liquidity manager')) {
    return `Add $${stake} of liquidity to ${name}'s deepest pool on ${chain} and leave the position in range.`;
  }
  if (kind.includes('yield') || kind.includes('farm') || kind.includes('leveraged farm')) {
    return `Deposit $${stake} of USDC into ${name}'s highest-TVL vault on ${chain} and let the yield compound.`;
  }
  if (kind.includes('bridge')) {
    return `Bridge $${stake} of USDC into ${chain} with ${name}, then use the bridged funds inside its app.`;
  }
  if (kind.includes('stak') || kind.includes('restak')) {
    return `Stake $${stake} of the chain's native asset through ${name} and hold the receipt token it issues.`;
  }
  if (kind.includes('perpetual') || kind.includes('derivative') || kind.includes('options')) {
    return `Post $${stake} of USDC as margin on ${name}, open one small hedged position, and close it after a week.`;
  }
  if (kind.includes('prediction')) {
    return `Fund your ${name} account with $${stake} and take one small position in an active market.`;
  }
  if (kind.includes('curator') || kind.includes('allocator') || kind.includes('capital')) {
    return `Allocate $${stake} into a ${name} vault on ${chain} and hold the vault shares.`;
  }
  if (kind.includes('rwa')) {
    return `Mint $${stake} of ${name}'s yield-bearing asset on ${chain} and hold it in your wallet.`;
  }
  if (kind.includes('stable') || kind.includes('cdp manager')) {
    return `Mint $${stake} of the stable asset through ${name} on ${chain} and keep the collateral ratio healthy.`;
  }
  if (kind.includes('insurance')) {
    return `Buy $${stake} of cover from ${name} on ${chain} and keep the policy active.`;
  }
  if (kind.includes('chain')) {
    return `Bridge $${stake} of USDC to ${name}'s chain and use one of its native apps every week.`;
  }
  return `Deposit $${stake} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with what it costs and
 * how long it takes. Every step is derived from the protocol's own record —
 * its category, its chains, its TVL and its age — never from a list of names.
 */
export function farmPlan(p: SnapProtocol, age: number | null): FarmStep[] {
  const chain = firstChain(p);
  const stake = stakeSize(p);
  const hold = holdWindow(age);
  const gas = stake >= 200 ? 8 : 4;
  return [
    {
      action: `Open a fresh wallet that holds only the funds you plan to farm with, and store its recovery phrase offline, never in a screenshot or a chat.`,
      cost: 'nothing to set up',
      time: '5 minutes',
    },
    {
      action: coreAction(p, stake, chain),
      cost: `$${stake} of capital plus about $${gas} of gas`,
      time: '15 minutes to set up',
    },
    {
      action: `Do one real action on ${p.name} every week — a deposit, a swap, a vote or a claim — so the activity spans more than one weekly snapshot.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      action: `Leave the position untouched for at least ${hold} days, then check the protocol's own points or rewards page before you move anything.`,
      cost: `the $${stake} stays in the position`,
      time: `${hold} days`,
    },
    {
      action: `When a claim opens, use only the claim link the protocol itself publishes on its own site or official account, and never pay anyone to claim for you.`,
      cost: 'no fee to check, gas only to claim',
      time: '10 minutes',
    },
    {
      action: `Log the wallet address, the dates and every transaction hash in one farm log, so you can prove the activity or unwind the position later.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The ranked board: every watchlist protocol, plus the early pre-token ones. */
export function buildBoard(snapshot: Snapshot, model: ModelParams = MODEL): BoardRow[] {
  const index = indexBySlug(snapshot.protocols);
  const chosen = new Map<string, SnapProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && canRank(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_LIMIT);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const s = scoreProtocol(p, snapshot.as_of, model);
    return { p, ...s };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => {
    const risk = riskScore(s.p, s.age);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token' as const,
      age_days: s.age,
      implied_value_usd: s.implied,
      risk_score: risk,
      risk_band: riskBand(risk),
      model: {
        tvl_multiple: model.tvl_multiple,
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growthMul),
        maturity_multiplier: round4(s.ageMul),
        reach_multiplier: round4(s.reachMul),
        age_days: s.age,
      },
      farm_steps: farmPlan(s.p, s.age).map(stepLine),
    };
  });
}

/** The live-token protocols, by market cap, for the separate trading view. */
export function liveSet(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !recordsNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_LIMIT)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** One board row in the dashboard's compact shape. */
function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    risk_score: row.risk_score,
    risk_band: row.risk_band,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    reach_multiplier: row.model.reach_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, built from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelParams = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveSet(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const total = board.reduce((n, r) => n + r.implied_value_usd, 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    total_implied_usd: total,
    watchlistSlugs: [...snapshot.watchlist],
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it carries the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotProblem('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotProblem('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotProblem('snapshot.json has no as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotProblem('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotProblem('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotProblem('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotProblem('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotProblem(`snapshot.json's protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotProblem(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null when it passes every check the gate runs on it. */
export function boardProblem(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `${r.slug} has ${r.farm_steps.length} farm steps`;
    }
    for (const s of r.farm_steps) {
      if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    }
  }
  return null;
}

/** The dashboard's whole dataset as one script tag's contents: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
