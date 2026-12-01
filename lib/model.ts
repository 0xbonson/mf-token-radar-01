// Value model, candidate selection, and farm-plan generator for token-radar-01.
//
// Every protocol is scored by one deterministic function of the snapshot's own fields:
//   implied = max(1, round(tvl_usd * catMult * spreadMult * persistMult * growthMult))
// No protocol name is special-cased. Live-token protocols are excluded from the ranked board
// and surfaced separately with their observed market capitalizations.

export interface SnapshotProtocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  default_category_multiple: number;
  category_multiples: Record<string, number>;
  spread_base: number;
  spread_chain_step: number;
  spread_chain_cap: number;
  spread_depth_weight: number;
  spread_depth_cap: number;
  persist_base: number;
  persist_age_weight: number;
  persist_age_days: number;
  persist_scale_weight: number;
  persist_scale_floor_usd: number;
  unknown_age_days: number;
  growth_floor: number;
  growth_cap: number;
  growth_weight: number;
  growth_half_life: number;
}

export const MODEL_VERSION = 'capture-v2';

export const MODEL: ModelConstants = {
  default_category_multiple: 0.22,
  category_multiples: {
    'Prediction Market': 0.50,
    'Derivatives': 0.50,
    'Chain': 0.46,
    'Privacy': 0.44,
    'Dexs': 0.40,
    'Interest Rate Derivatives': 0.40,
    'Cross Chain Bridge': 0.38,
    'Payments': 0.36,
    'Bridge': 0.34,
    'OTC Marketplace': 0.34,
    'Lending': 0.33,
    'Uncollateralized Lending': 0.33,
    'CDP': 0.31,
    'Collateral Markets': 0.31,
    'Crypto Card Issuer': 0.30,
    'CDP Manager': 0.29,
    'Basis Trading': 0.29,
    'Dual-Token Stablecoin': 0.29,
    'Canonical Bridge': 0.27,
    'Yield': 0.27,
    'Leveraged Farming': 0.27,
    'Insurance': 0.27,
    'Yield Aggregator': 0.25,
    'Liquidity Manager': 0.25,
    'Governance Incentives': 0.25,
    'RWA': 0.24,
    'Indexes': 0.24,
    'CeDeFi': 0.23,
    'Stablecoin Wrapper': 0.23,
    'Farm': 0.22,
    'Onchain Capital Allocator': 0.20,
    'Risk Curators': 0.18,
    'Restaking': 0.18,
    'Staking Pool': 0.16,
    'Liquid Restaking': 0.16,
    'Decentralized BTC': 0.16,
    'Liquid Staking': 0.15,
    'Anchor BTC': 0.14,
    'Restaked BTC': 0.14,
  },
  spread_base: 0.92,
  spread_chain_step: 0.04,
  spread_chain_cap: 6,
  spread_depth_weight: 0.04,
  spread_depth_cap: 3,
  persist_base: 0.72,
  persist_age_weight: 0.34,
  persist_age_days: 1095,
  persist_scale_weight: 0.12,
  persist_scale_floor_usd: 5_000_000,
  unknown_age_days: 270,
  growth_floor: -50,
  growth_cap: 100,
  growth_weight: 0.18,
  growth_half_life: 35,
};

export const LIVE_ROWS = 60;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export type Tier = 'watchlist' | 'above-floor' | 'early';

export interface ScoreBreakdown {
  category_multiple: number;
  spread_multiplier: number;
  persist_multiplier: number;
  growth_pct: number;
  growth_multiplier: number;
  effective_multiple: number;
  age_days: number | null;
}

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
  tier: Tier;
  age_days: number | null;
  implied_value_usd: number;
  model: ScoreBreakdown;
  farm_steps: string[];
}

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
  tier: Tier;
  implied_value_usd: number;
  category_multiple: number;
  spread_multiplier: number;
  persist_multiplier: number;
  growth_multiplier: number;
  effective_multiple: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  mcap_tvl_ratio: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  above_floor_non_watchlist: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function categoryMultiple(category: string | null, model: ModelConstants): number {
  if (category !== null && Object.prototype.hasOwnProperty.call(model.category_multiples, category)) {
    return model.category_multiples[category]!;
  }
  return model.default_category_multiple;
}

export function scoreProtocol(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): { implied: number; breakdown: ScoreBreakdown } {
  const age = ageDays(asOf, protocol.listed_at);
  const catMult = categoryMultiple(protocol.category, model);

  const chainCount = Math.max(1, protocol.chains.length);
  const extraChains = Math.min(chainCount - 1, model.spread_chain_cap);
  const perChainMillions = Math.max(1, protocol.tvl_usd / chainCount / 1_000_000);
  const depthScore = Math.min(Math.log10(perChainMillions), model.spread_depth_cap);
  const spreadMult = model.spread_base + extraChains * model.spread_chain_step + depthScore * model.spread_depth_weight;

  const ageForModel = age ?? model.unknown_age_days;
  const ageScore = Math.min(Math.max(ageForModel, 0), model.persist_age_days) / model.persist_age_days;
  const scaleRatio = Math.max(protocol.tvl_usd, model.persist_scale_floor_usd) / model.persist_scale_floor_usd;
  const scaleScore = Math.min(Math.max(Math.log10(scaleRatio) / 3, 0), 1);
  const persistMult = model.persist_base + model.persist_age_weight * ageScore + model.persist_scale_weight * scaleScore;

  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + model.growth_weight * (growthPct / (Math.abs(growthPct) + model.growth_half_life));

  const effMult = catMult * spreadMult * persistMult * growthMult;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * effMult));

  return {
    implied,
    breakdown: {
      category_multiple: round4(catMult),
      spread_multiplier: round4(spreadMult),
      persist_multiplier: round4(persistMult),
      growth_pct: round4(growthPct),
      growth_multiplier: round4(growthMult),
      effective_multiple: round4(effMult),
      age_days: age,
    },
  };
}

const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_OR_STAKED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const EXCLUDED_EARLY_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
]);

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isCleanCandidate(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !EXCLUDED_EARLY_CATEGORIES.has(p.category ?? '') &&
    !VERSIONED_NAME.test(p.name) &&
    !WRAPPED_OR_STAKED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

interface GasProfile {
  setup: number;
  weekly: number;
  unwind: number;
  label: string;
}

function fmtGas(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

function assetFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const ch = chain.toLowerCase();
  if (ch === 'bitcoin' || c.includes('btc')) return 'BTC';
  if (ch === 'bittensor') return 'TAO';
  if (c.includes('stak')) return `${chain} staking asset`;
  return 'USDC';
}

function gasProfileFor(chain: string): GasProfile {
  const c = chain.toLowerCase();
  if (c === 'ethereum') return { setup: 10, weekly: 4, unwind: 8, label: 'Ethereum L1 gas' };
  if (c === 'bitcoin') return { setup: 8, weekly: 3, unwind: 6, label: 'Bitcoin network fee' };
  return { setup: 1, weekly: 0.5, unwind: 1, label: `${chain} network fees` };
}

function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 1000;
  if (tvlUsd >= 250_000_000) return 500;
  if (tvlUsd >= 50_000_000) return 250;
  if (tvlUsd >= 15_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null || age < 180) return 90;
  if (age < 540) return 60;
  return 45;
}

function categoryPlanDetails(
  p: SnapshotProtocol,
  capital: number,
  chain: string,
  asset: string,
): { entry: string; weekly: string; unwind: string } {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  const smallStep = Math.max(15, Math.round(capital * 0.2));

  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return {
      entry: `Supply $${capital} of ${asset} to ${n} on ${chain} and borrow 30%-40% in a correlated stable asset (~3%-7% base APY; mind liquidation and oracle lag).`,
      weekly: `Repay or adjust $${smallStep} of the loan balance once every 7 days on ${chain} to record active borrower history across epochs.`,
      unwind: `Repay the borrowed balance in full, withdraw the $${capital} ${asset} collateral from ${n}, and revoke token approvals.`,
    };
  }
  if (c.includes('dex') || c.includes('liquidity manager')) {
    return {
      entry: `Provide $${capital} of ${asset} liquidity into ${n}'s deepest 50/50 or core pool on ${chain} (~4%-15% fee APR; watch impermanent loss).`,
      weekly: `Execute a $${smallStep} swap and claim or rebalance pool fees every 7 days so volume and LP duration both register.`,
      unwind: `Remove LP shares on ${n}, settle residual tokens back to ${asset} if desired, and keep transaction hashes logged.`,
    };
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('farm') || c.includes('index')) {
    return {
      entry: `Deposit $${capital} of ${asset} into ${n}'s flagship vault on ${chain} (~4%-11% variable yield; carries underlying market bad-debt risk).`,
      weekly: `Inspect vault allocation once a week and rotate $${smallStep} into a secondary vault every 14 days to log multi-vault usage.`,
      unwind: `Submit a standard vault redemption (respecting any epoch cooldown) and withdraw ${asset} back to your cold wallet.`,
    };
  }
  if (c.includes('basis') || c.includes('stable')) {
    return {
      entry: `Mint $${capital} of ${n}'s yield-bearing dollar on ${chain} and stake it in the savings contract (~6%-14% funding carry; watch depeg risk).`,
      weekly: `Check collateral backing weekly and execute one $${smallStep} mint, stake, or secondary-pool swap every 7-14 days.`,
      unwind: `Initiate unstaking cooldown early, redeem the underlying ${asset} through ${n}'s primary mint/redeem contract, and verify settlement.`,
    };
  }
  if (c.includes('rwa') || c.includes('cedefi')) {
    return {
      entry: `Allocate $${capital} of ${asset} into ${n}'s tokenized yield instrument on ${chain} (~4%-6% T-bill or credit yield; watch issuer redemption delays).`,
      weekly: `Claim or compound accrued yield once every 7-14 days and hold the receipt asset unmoved across weekly snapshots.`,
      unwind: `Queue redemption on ${n} ahead of your target exit date (T+1 to T+3 settlement on RWA rails) and confirm ${asset} receipt.`,
    };
  }
  if (c.includes('derivative') || c.includes('leveraged')) {
    return {
      entry: `Deposit $${capital} ${asset} margin on ${n} (${chain}) and run a 1.5x-2x delta-hedged position (~5%-15% maker/funding range; watch liquidation).`,
      weekly: `Place 2-3 maker limit orders or cycle a $${smallStep} hedged trade each week to accumulate active trading days and open interest.`,
      unwind: `Close all open positions and resting limit orders first, wait for final funding settlement, then withdraw $${capital} margin.`,
    };
  }
  if (c.includes('prediction')) {
    return {
      entry: `Fund $${capital} ${asset} on ${n} (${chain}) and split across 2-3 high-liquidity markets via resting limit orders (binary resolution risk).`,
      weekly: `Refresh at least 2 limit orders per week across active markets to build maker volume and repeat-week presence.`,
      unwind: `Cancel open quotes, settle resolved markets or sell positions into the book, and withdraw ${asset} from ${n}.`,
    };
  }
  if (c.includes('stak') || c.includes('btc')) {
    return {
      entry: `Stake or delegate $${capital} of ${asset} through ${n} on ${chain} (~2%-5% staking yield; watch slashing and receipt depeg).`,
      weekly: `Verify active delegation and claim or compound staking rewards every 7-14 days without breaking continuous stake duration.`,
      unwind: `Request unbonding on ${n} (allow 7-21 day queue if native) or exit via a deep liquid pool with <0.3% slippage.`,
    };
  }
  if (c.includes('bridge') || c.includes('payment')) {
    return {
      entry: `Bridge $${capital} of ${asset} to or from ${chain} via ${n} and keep the bridged balance deployed in a destination ecosystem app.`,
      weekly: `Run one $${smallStep} transfer across a distinct route pair every 7-14 days (pure relayer exposure, no base yield).`,
      unwind: `Bridge funds back to your home chain via ${n} or an official canonical route and verify final settlement.`,
    };
  }
  if (c === 'chain') {
    return {
      entry: `Bridge $${capital} of ${asset} onto ${n} (${chain}) and deploy it into a top native DEX or lending pool (~3%-8% base yield; sequencer risk).`,
      weekly: `Submit 2-3 native transactions per week (small swaps, LP adjustments, or transfers) to sustain active-week streaks.`,
      unwind: `Exit native apps back to ${asset}, bridge out through ${n}'s canonical bridge, and keep a trace of gas spent.`,
    };
  }
  return {
    entry: `Deploy $${capital} of ${asset} into ${n}'s core product on ${chain} (~3%-8% category range; evaluate smart-contract audit scope first).`,
    weekly: `Perform one qualifying on-chain interaction of ~$${smallStep} each week on ${chain} so multiple snapshots record your wallet.`,
    unwind: `Exit the ${n} position back to ${asset}, revoke unused token allowances, and archive transaction records.`,
  };
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'Ethereum';
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const gas = gasProfileFor(chain);
  const asset = assetFor(p, chain);
  const weeks = Math.max(1, Math.round(hold / 7));
  const totalGas = Math.round((gas.setup + gas.unwind + weeks * gas.weekly) * 10) / 10;
  const plan = categoryPlanDetails(p, capital, chain, asset);

  return [
    {
      text: `Prepare a dedicated wallet on ${chain} funded with $${capital} in ${asset} plus a $${Math.ceil(totalGas + 5)} gas buffer; keep keys isolated from your main vault.`,
      cost: `$${capital} principal + $${Math.ceil(totalGas + 5)} ${gas.label} buffer`,
      time: '10 minutes',
    },
    {
      text: plan.entry,
      cost: `$${capital} deployed + ~${fmtGas(gas.setup)} setup gas`,
      time: '15 minutes',
    },
    {
      text: plan.weekly,
      cost: `~${fmtGas(gas.weekly)}/week in ${gas.label}`,
      time: '10 minutes/week',
    },
    {
      text: `Hold the active position across at least ${hold} days (${weeks} weekly epochs) so retroactive snapshots capture sustained TVL and cadence.`,
      cost: `~${fmtGas(totalGas)} estimated round-trip + weekly gas`,
      time: `${hold} days`,
    },
    {
      text: `${plan.unwind} Never pay a third-party claim fee, and claim rewards only from the domain published by ${p.name}.`,
      cost: `~${fmtGas(gas.unwind)} exit gas; $0 claim fee`,
      time: '15 minutes',
    },
    {
      text: `Risk notice: ${p.name} records no token today and may never issue one; points or snapshots can dilute or filter wallets, and implied value is not a payout promise.`,
      cost: `opportunity cost on $${capital} for ${hold} days`,
      time: 'ongoing',
    },
  ];
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Keep position records and verify official links.`;
  return s;
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isCleanCandidate(p)) {
      chosen.set(p.slug, p);
    }
  }

  const scored = [...chosen.values()].map((p) => {
    const { implied, breakdown } = scoreProtocol(p, snapshot.as_of, model);
    const tier: Tier = watchlistSet.has(p.slug)
      ? 'watchlist'
      : p.tvl_usd >= snapshot.floor_usd
        ? 'above-floor'
        : 'early';
    return { p, implied, breakdown, tier };
  });

  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => ({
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
    token_status: 'pre-token',
    tier: s.tier,
    age_days: s.breakdown.age_days,
    implied_value_usd: s.implied,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days).map(stepText),
  }));
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      mcap_tvl_ratio: p.tvl_usd > 0 && p.mcap_usd !== null ? Math.round((p.mcap_usd / p.tvl_usd) * 100) / 100 : null,
      change_7d: p.change_7d,
    }));
}

export function radarRow(row: BoardRow): RadarRow {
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
    tier: row.tier,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    spread_multiplier: row.model.spread_multiplier,
    persist_multiplier: row.model.persist_multiplier,
    growth_multiplier: row.model.growth_multiplier,
    effective_multiple: row.model.effective_multiple,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const aboveFloorNonWatchlist = board.filter((r) => r.tier === 'above-floor').length;
  const earlySize = board.filter((r) => r.tier === 'early').length;
  const totalImpliedUsd = board.reduce((acc, r) => acc + r.implied_value_usd, 0);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    above_floor_non_watchlist: aboveFloorNonWatchlist,
    early_size: earlySize,
    live_size: live.length,
    total_implied_usd: totalImpliedUsd,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json must be a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json lacks a valid as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json lacks a source field');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json lacks a valid floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json lacks a protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json lacks a valid watchlist array');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`protocol ${i} lacks slug, name, or tvl_usd`);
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

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied_value_usd`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share implied_value_usd ${board[0]!.implied_value_usd}`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has a step of ${len} chars`;
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) {
      return `${r.slug} has out-of-range implied value ${r.implied_value_usd}`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
