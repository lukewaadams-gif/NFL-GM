// Player contracts: market value, agent demands, offer evaluation and the day-by-day negotiation flow.
//
// Market value is a logistic pay curve per position (share of the salary cap as a function of overall rating), fitted to
// the real contracts in the data pack that were signed in 2025-2026 (see tests/contracts.test.ts for the calibration
// table), then adjusted for age and potential. Everything scales with the cap of the year being priced.
//
// Simplifications: no state tax, no agent personalities, no offer sheets for restricted free agents; an extension is a
// new contract that starts when the current one ends (its signing bonus starts prorating then, not immediately).

import type { ContractOffer, GameState, Negotiation, OfferTerms, Player, Pos } from './types';
import { POS_VALUE, fitDelta, ovrWeights } from './ratings';
import { chance, nextId, randNorm, shuffle } from './rng';
import { addDays, clamp, daysBetween, fmtMoney } from './util';
import {
  capHit, capRoomAfter, capYear, contractFromOffer, lastContractYear, leagueCap, minimumSalary, playerFreeAgentType, recordFaSign,
} from './cap';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const sig = (x: number) => 1 / (1 + Math.exp(-x));

// ---------------------------------------------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------------------------------------------

export const MARKET = {
  /**
   * Pay curve per position: APY share of the cap (%) = floor + (top - floor) * sigmoid((ovr - mid) / w) / sigmoid((99 - mid) / w).
   * `top` is what a 99 would earn. Least-squares fit in log space on pack contracts signed 2025-26; QB and RB tops set by hand
   * so elite players land in the real ranges (QB $50-65M, RB $12-20M at a $301.2M cap).
   */
  curve: {
    QB: { top: 21, mid: 80, w: 3.5 }, RB: { top: 7, mid: 87, w: 4 }, FB: { top: 1.75, mid: 76, w: 4.5 }, WR: { top: 11.75, mid: 84, w: 3 },
    TE: { top: 5.75, mid: 83, w: 4 }, OT: { top: 9.5, mid: 80, w: 3 }, OG: { top: 7.75, mid: 80, w: 3.5 }, C: { top: 7.5, mid: 85, w: 4 },
    EDGE: { top: 14, mid: 84, w: 4 }, DT: { top: 10.25, mid: 84, w: 3.5 }, LB: { top: 6.5, mid: 85, w: 4 }, CB: { top: 10.75, mid: 86, w: 3.5 },
    S: { top: 8.75, mid: 87, w: 4.5 }, K: { top: 2.25, mid: 76, w: 3 }, P: { top: 1.5, mid: 76, w: 4.5 }, LS: { top: 0.7, mid: 80, w: 6 },
  } as Record<Pos, { top: number; mid: number; w: number }>,
  /** Replacement-level pay as % of the cap (about the veteran minimum). */
  floorShare: 0.38,
  /** Last age at which a position is still paid in full; pay drops after it. */
  peakEnd: { QB: 34, RB: 27, FB: 30, WR: 29, TE: 30, OT: 31, OG: 31, C: 32, EDGE: 29, DT: 30, LB: 29, CB: 28, S: 29, K: 36, P: 36, LS: 37 } as Record<Pos, number>,
  /** Share of the gap between overall and potential a young player is paid for. */
  potentialWeight: 0.2,
  /** Starters per position (depth-chart role factor). */
  starters: { QB: 1, RB: 1, FB: 1, WR: 3, TE: 1, OT: 2, OG: 2, C: 1, EDGE: 2, DT: 2, LB: 2, CB: 3, S: 2, K: 1, P: 1, LS: 1 } as Record<Pos, number>,
  /** Offer scoring: discount rate, weight of non-guaranteed money in year 0, its yearly decay, weight of incentives. */
  discount: 0.08, unguaranteed: 0.85, decay: 0.82, incentives: 0.2,
  /** Longest term scored, and the share of his market APY a player counts on for a year without a contract. */
  horizon: 6, reentry: 0.5,
  /** Agents open this far above market value (plus up to `greedSpread` either way for greed). */
  openingPremium: 1.06, greedSpread: 0.1,
  /** Score ratio (offer / ask) a player accepts at neutral mood. */
  acceptAt: 0.94,
};

// ---------------------------------------------------------------------------------------------------------------
// Generic helpers (reusable for coach / staff contracts)
// ---------------------------------------------------------------------------------------------------------------

/** Present value of yearly amounts (index 0 = paid now) at a discount rate. Pure. */
export function presentValue(amounts: number[], rate: number = MARKET.discount): number {
  let pv = 0;
  for (let t = 0; t < amounts.length; t++) pv += amounts[t] / (1 + rate) ** t;
  return pv;
}

export interface ValueWeights { discount: number; unguaranteed: number; decay: number; incentives: number }

/** Guaranteed and non-guaranteed cash per contract year of an offer (signing bonus is guaranteed, paid in year 0). Pure. */
export function offerCashflows(terms: OfferTerms): { gtd: number[]; open: number[] } {
  const gtd: number[] = [], open: number[] = [];
  for (let i = 0; i < terms.years; i++) {
    const base = terms.salaries[i] ?? terms.salaries[terms.salaries.length - 1] ?? 0;
    const roster = terms.rosterBonus?.[i] || 0;
    gtd.push((i === 0 ? terms.signingBonus || 0 : 0) + (i < terms.gtdYears ? base : 0));
    open.push((i < terms.gtdYears ? 0 : base) + roster);
  }
  return { gtd, open };
}

/**
 * Risk-weighted present value of an offer: guaranteed money counts in full, non-guaranteed money is weighted down (more
 * each year further out), everything is discounted so early cash counts more, incentives count for little. Pure.
 */
export function weightedOfferValue(terms: OfferTerms, w: Partial<ValueWeights> = {}): number {
  const d = w.discount ?? MARKET.discount, u = w.unguaranteed ?? MARKET.unguaranteed, k = w.decay ?? MARKET.decay, inc = w.incentives ?? MARKET.incentives;
  const { gtd, open } = offerCashflows(terms);
  let v = 0;
  for (let t = 0; t < terms.years; t++) v += (gtd[t] + open[t] * u * k ** t + (terms.incentives || 0) * inc) / (1 + d) ** t;
  return v;
}

/** Total value, average per year and practical guarantee (signing bonus + guaranteed base salaries) of an offer. Pure. */
export function offerSummary(terms: OfferTerms): { total: number; apy: number; guaranteed: number; years: number } {
  const { gtd, open } = offerCashflows(terms);
  const g = gtd.reduce((a, b) => a + b, 0), total = g + open.reduce((a, b) => a + b, 0);
  return { total: r3(total), apy: r3(total / Math.max(1, terms.years)), guaranteed: r3(g), years: terms.years };
}

export type Verdict = 'insulting' | 'far apart' | 'getting closer' | 'acceptable' | 'take it now';
/** Mood change (0-100 scale) each verdict causes. */
export const VERDICT_MOOD: Record<Verdict, number> = { insulting: -12, 'far apart': -4, 'getting closer': 2, acceptable: 5, 'take it now': 8 };

/**
 * Compare an offer's score with the asking score. `acceptAt` is the ratio at which the person says yes.
 * Returns the ratio and a five-step verdict. Pure; reusable for any kind of contract talk.
 */
export function compareScores(score: number, ask: number, acceptAt: number = MARKET.acceptAt): { ratio: number; verdict: Verdict; accept: boolean } {
  const ratio = ask > 0 ? score / ask : 1;
  const verdict: Verdict = ratio < acceptAt * 0.66 ? 'insulting' : ratio < acceptAt * 0.87 ? 'far apart' : ratio < acceptAt ? 'getting closer' : ratio < acceptAt + 0.09 ? 'acceptable' : 'take it now';
  return { ratio, verdict, accept: ratio >= acceptAt };
}

// ---------------------------------------------------------------------------------------------------------------
// Market value
// ---------------------------------------------------------------------------------------------------------------

export interface MarketValue {
  apy: number;        // expected average per year, $M
  years: number;      // expected contract length
  gtdShare: number;   // expected share of the total that is guaranteed
  total: number;
  capShare: number;   // apy / cap
}

/** Pay multiplier for age at a position: 1 up to the end of the prime, then falling (never below 0.45). Pure. */
export function ageFactor(pos: Pos, age: number): number {
  const d = age - MARKET.peakEnd[pos];
  return d <= 0 ? 1 : Math.max(0.45, 1 - 0.035 * d - 0.01 * d * d);
}

/** APY share of the cap (0-1) the pay curve gives a rating at a position, before age. Pure. */
export function payCurveShare(pos: Pos, ovr: number): number {
  const c = MARKET.curve[pos] || { top: POS_VALUE[pos] * 20, mid: 84, w: 4 };
  const f = MARKET.floorShare;
  return (f + (c.top - f) * sig((ovr - c.mid) / c.w) / sig((99 - c.mid) / c.w)) / 100;
}

/**
 * What the market would pay a player on a new contract starting in `year` (default: the current league year): APY, length
 * and guarantee share from his position's pay scale, overall, potential (young players only), age curve and that year's
 * cap. Never below his minimum salary. Does not mutate.
 */
export function marketValue(state: GameState, player: Player, year: number = capYear(state)): MarketValue {
  const pos = player.pos, age = player.age;
  const young = age <= 24 ? 1 : age <= 26 ? 0.6 : 0;
  const eff = player.ovr + MARKET.potentialWeight * young * Math.max(0, (player.pot || player.ovr) - player.ovr);
  const share = payCurveShare(pos, eff) * ageFactor(pos, age);
  const cap = leagueCap(state, year);
  const exp = player.exp + Math.max(0, year - state.season);
  const min = minimumSalary(exp, year);
  const apy = Math.max(min, share * cap);
  const s = apy / cap;
  const d = age - MARKET.peakEnd[pos];
  let years = s >= 0.08 ? 4 : s >= 0.04 ? 3 : s >= 0.015 ? 2 : 1;
  if (s >= 0.04 && age <= 27) years++;
  if (pos === 'QB' && s >= 0.12 && age <= 31) years = 5;
  if ((pos === 'K' || pos === 'P' || pos === 'LS') && s >= 0.008) years = Math.max(years, 3);
  if (d > -1) years -= Math.ceil((d + 1) / 2);
  years = clamp(years, 1, 5);
  let gtdShare = s < 0.006 ? 0.05 : s < 0.015 ? 0.35 : 0.5 + Math.min(0.15, s * 1.2);
  if (years === 1 && s >= 0.006) gtdShare += 0.25;
  if (pos === 'QB' && s >= 0.1) gtdShare += 0.05;
  gtdShare = clamp(gtdShare, 0, 0.9);
  return { apy: r3(apy), years, gtdShare: r3(gtdShare), total: r3(apy * years), capShare: s };
}

/**
 * Build conventional offer terms for an APY, length and guarantee share: a signing bonus of up to 35% of the total,
 * base salaries that rise 10% a year (never under the minimum) and enough leading guaranteed years to reach the
 * guarantee target. `exp` = credited seasons in the first contract year. Pure.
 */
export function buildTerms(apy: number, years: number, gtdShare: number, exp: number, startYear: number, ntc = false): OfferTerms {
  years = clamp(Math.round(years), 1, 6);
  const mins: number[] = [];
  for (let i = 0; i < years; i++) mins.push(minimumSalary(exp + i, startYear + i));
  const minSum = mins.reduce((a, b) => a + b, 0);
  const total = Math.max(apy * years, minSum);
  let sb = apy < mins[0] * 1.1 ? 0 : total * clamp(gtdShare * 0.5, 0, 0.35);
  if (total - sb < minSum) sb = Math.max(0, total - minSum);
  const extra = total - sb - minSum;
  let wsum = 0;
  for (let i = 0; i < years; i++) wsum += 1 + 0.1 * i;
  const salaries = mins.map((m, i) => r3(m + extra * (1 + 0.1 * i) / wsum));
  sb = r3(sb);
  const target = gtdShare * total;
  let gtdYears = 0, acc = sb;
  while (gtdYears < years && target - acc > 0.5 * salaries[gtdYears]) acc += salaries[gtdYears++];
  return { years, salaries, signingBonus: sb, rosterBonus: salaries.map(() => 0), gtdYears, voidYears: 0, incentives: 0, ntc };
}

/** Scale the money of offer terms by `f`, keeping every base salary at or above the minimum. Pure. */
export function scaleTerms(terms: OfferTerms, f: number, exp: number, startYear: number): OfferTerms {
  return {
    ...terms,
    salaries: terms.salaries.slice(0, terms.years).map((s, i) => r3(Math.max(minimumSalary(exp + i, startYear + i), s * f))),
    signingBonus: r3((terms.signingBonus || 0) * f),
    rosterBonus: (terms.rosterBonus || []).slice(0, terms.years).map(b => r3(b * f)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Team factors
// ---------------------------------------------------------------------------------------------------------------

/** How good a club looks to a player, -1 (bottom) .. +1 (top contender): this season's record once it means something, else last season's, else the club's strategy. */
export function teamQuality(state: GameState, teamId: string): number {
  const t = state.teams[teamId];
  if (!t) return 0;
  const rec = t.record;
  const g = rec ? rec.w + rec.l + rec.t : 0;
  let prior = t.strategy === 'contend' ? 0.35 : t.strategy === 'rebuild' ? -0.35 : 0;
  let last: { w: number; l: number; t: number; playoff: string | null; season: number } | undefined;
  for (const h of state.history || []) if (h.team === teamId && h.season < state.season + (g ? 0 : 1) && (!last || h.season > last.season)) last = h;
  if (last && last.w + last.l + last.t > 0) prior = 0.6 * ((last.w + 0.5 * last.t) / (last.w + last.l + last.t) - 0.5) * 2.4 + 0.4 * prior + (last.playoff ? 0.1 : 0);
  if (!g) return clamp(prior, -1, 1);
  const cur = ((rec.w + 0.5 * rec.t) / g - 0.5) * 2.4;
  const wt = Math.min(1, g / 10);
  return clamp(wt * cur + (1 - wt) * prior, -1, 1);
}

/** Overall ratings at a position for every club, best first (one pass over the players). */
function posDepth(state: GameState, pos: Pos, excludePid?: string): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const id in state.players) {
    const q = state.players[id];
    if (q.pos !== pos || !q.team || id === excludePid || q.status === 'PS' || q.status === 'RET') continue;
    (out[q.team] = out[q.team] || []).push(q.ovr);
  }
  for (const k in out) out[k].sort((a, b) => b - a);
  return out;
}

export interface TeamFactors { factor: number; contender: number; scheme: number; role: number; loyalty: number; morale: number; quality: number; wouldStart: boolean }

/**
 * Multiplier a player puts on a club's money (1 = neutral): contenders are worth more to players who want to win (and
 * losers less), a scheme that suits him and a starting job add a little, being buried on the depth chart costs, loyal
 * players favour their current club and unhappy ones discount it. Does not mutate.
 */
export function teamFactors(state: GameState, p: Player, teamId: string, depth?: Record<string, number[]>): TeamFactors {
  const team = state.teams[teamId];
  const quality = teamQuality(state, teamId);
  const win = (p.pers.winner - 50) / 50;
  const contender = 0.05 * quality + 0.09 * Math.max(0, win) * quality + 0.03 * win * Math.max(0, quality);
  const hasWeights = Object.keys(ovrWeights(p.pos)).length > 0;
  const scheme = hasWeights && team ? clamp(fitDelta(p, team) * 0.006, -0.03, 0.03) : 0;
  const ovrs = (depth || posDepth(state, p.pos, p.id))[teamId] || [];
  const better = ovrs.filter(o => o > p.ovr).length;
  const starters = MARKET.starters[p.pos];
  const wouldStart = better < starters;
  let role = 0;
  if (wouldStart) role = p.pos === 'QB' ? 0.04 : 0.02;
  else if (p.ovr >= 72) role = -Math.min(0.1, (p.pos === 'QB' ? 0.1 : 0.035) * (better - starters + 1));
  const own = p.team === teamId || (p as PlayerFaExt).lastTeam === teamId;
  const loyalty = own ? 0.09 * Math.max(0, p.pers.loyalty - 40) / 60 + 0.01 * Math.min(5, p.yearsWithTeam || 0) / 5 : 0;
  const morale = own ? clamp((p.morale - 50) / 50, -1, 0.4) * 0.06 : 0;
  const factor = clamp(1 + contender + scheme + role + loyalty + morale, 0.75, 1.25);
  return { factor, contender, scheme, role, loyalty, morale, quality, wouldStart };
}

// ---------------------------------------------------------------------------------------------------------------
// Demands
// ---------------------------------------------------------------------------------------------------------------

export type NegContext = 'extension' | 'fa' | 'resign';
/** Extra fields this module keeps on a Negotiation (plain JSON). */
export interface NegotiationExt extends Negotiation {
  context: NegContext; team: string; opened: string;
  askMult: number;                  // drift of the asking price (1 = opening ask)
  rounds: number;                   // decisions that ended without a deal
  lastDrift?: string;
  refusalKind?: 'early' | 'rookie' | 'holdout' | 'trade-request' | 'loser' | 'unhappy' | 'broke-off';
  closed?: string;                  // set once the player has signed somewhere
  ai?: boolean;                     // opened by the AI market, the user is not involved
}
/** Extra fields this module reads/writes on a Player when he changes clubs as a free agent. */
export interface PlayerFaExt extends Player { lastTeam?: string | null; faStatus?: 'UFA' | 'RFA' | 'ERFA' | 'SFA' }

export interface PlayerDemand {
  terms: OfferTerms;             // what the agent opens with for this club
  apy: number; guaranteed: number;
  market: MarketValue;
  startYear: number;             // first league year of the new deal
  refuses: string | null;        // why he will not negotiate with this club right now (null = he will)
  refusalKind?: NegotiationExt['refusalKind'];
  notes: string[];               // plain-language reasons the number is what it is
}

/** First league year a new contract with `teamId` would cover: after his current deal if that club still has him under contract, else now. */
export function offerStartYear(state: GameState, p: Player, teamId: string): number {
  const cy = capYear(state);
  return p.contract && p.team === teamId && lastContractYear(p.contract) >= cy ? lastContractYear(p.contract) + 1 : cy;
}

const expAt = (state: GameState, p: Player, year: number) => p.exp + Math.max(0, year - state.season);

/** Team-neutral asking terms (before the club-specific adjustment). */
function baseAsk(state: GameState, p: Player, context: NegContext, startYear: number, askMult: number, notes?: string[]): { terms: OfferTerms; market: MarketValue } {
  const market = marketValue(state, p, startYear);
  const min = minimumSalary(expAt(state, p, startYear), startYear);
  const greed = (p.pers.greed - 50) / 50;
  let mult = (MARKET.openingPremium + MARKET.greedSpread * greed) * askMult;
  if (notes && greed > 0.4) notes.push('He is known to chase the last dollar.');
  if (notes && greed < -0.4) notes.push('Money is not what drives him.');
  if (context === 'extension') { mult *= 0.96; notes?.push('Security a year early is worth a small discount to him.'); }
  if (p.holdout) { mult *= 1.06; notes?.push('He is holding out for a raise.'); }
  let gtd = market.gtdShare;
  if (p.age >= 30 && market.capShare >= 0.006) { gtd = Math.min(0.92, gtd + 0.035 * (p.age - 29)); notes?.push('At his age he wants the money guaranteed.'); }
  const apy = market.apy <= min * 1.08 ? market.apy : Math.max(min, market.apy * mult);
  return { terms: buildTerms(apy, market.years, gtd, expAt(state, p, startYear), startYear, market.capShare >= 0.12), market };
}

/**
 * Player's own score for offer terms: risk-weighted value of the money, plus what he expects to earn on his next deal in
 * the years of his asking term that the offer does not cover, minus what he gives up in years the offer locks in beyond
 * his asking term (`askYears`). Monotonic in every money field.
 */
function playerScore(p: Player, terms: OfferTerms, market: MarketValue, askYears: number): number {
  const u = MARKET.unguaranteed * (1 - 0.025 * clamp(p.age - 28, 0, 8));
  let v = weightedOfferValue(terms, { unguaranteed: u });
  const a0 = ageFactor(p.pos, p.age);
  const next = (t: number) => market.apy * (ageFactor(p.pos, p.age + t) / a0) * MARKET.reentry / (1 + MARKET.discount) ** t;
  for (let t = terms.years; t < askYears; t++) v += next(t);
  for (let t = askYears; t < Math.min(terms.years, MARKET.horizon); t++) v -= next(t);
  if (terms.ntc) v *= 1.01;
  return v;
}

/** Scale `terms` so the player's score times `factor` equals `target` (bisection; stops at the minimum salary). */
function fitTermsToScore(state: GameState, p: Player, terms: OfferTerms, market: MarketValue, factor: number, target: number, startYear: number): OfferTerms {
  const exp = expAt(state, p, startYear);
  let lo = 0.4, hi = 2.2;
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    if (playerScore(p, scaleTerms(terms, mid, exp, startYear), market, terms.years) * factor < target) lo = mid; else hi = mid;
  }
  return scaleTerms(terms, hi, exp, startYear);
}

/**
 * What the player's agent opens with for a given club and situation, plus any reason he will not talk at all.
 * Greed raises the ask, loyalty lowers it for his current club, a winner takes less from a contender (and wants more
 * from a loser), older players want more of it guaranteed. Refusals: extension asked too early (more than two seasons
 * left, or a rookie deal before its third season is over), holding out (only meetDemand works), trade request, an
 * unhappy player who wants to test the market, or a win-first player approached by a losing club. Does not mutate.
 */
export function playerDemand(state: GameState, pid: string, teamId: string, context: NegContext, askMult = 1): PlayerDemand {
  const p = state.players[pid];
  const notes: string[] = [];
  const startYear = offerStartYear(state, p, teamId);
  const { terms: ask, market } = baseAsk(state, p, context, startYear, askMult, notes);
  const tf = teamFactors(state, p, teamId);
  const target = playerScore(p, ask, market, ask.years);
  const terms = Math.abs(tf.factor - 1) < 0.002 ? ask : fitTermsToScore(state, p, ask, market, tf.factor, target, startYear);
  if (tf.loyalty > 0.03) notes.push('He likes it here and will give the club a discount.');
  if (tf.contender > 0.04) notes.push('He wants to win and sees a contender.');
  if (tf.contender < -0.04) notes.push('He wants to win and it will cost extra to bring him to a losing club.');
  if (tf.role < -0.03) notes.push('He would not start here and wants to be paid for that.');
  if (tf.morale < -0.02) notes.push('He is unhappy with the club.');

  let refuses: string | null = null, refusalKind: NegotiationExt['refusalKind'];
  const cy = capYear(state);
  const own = p.team === teamId;
  if (own && p.contract && lastContractYear(p.contract) >= cy) {
    const left = p.contract.years.filter(y => !y.void && y.y >= cy).length;
    const rookieDeal = p.contract.rookie || (!!p.draft && p.draft.year === p.contract.signed);
    const seasonDone = state.phase !== 'REGULAR' && state.phase !== 'CAMP' && !['FREE_AGENCY', 'PRE_DRAFT', 'DRAFT', 'POST_DRAFT'].includes(state.phase);
    const seasonsPlayed = cy - p.contract.signed + (seasonDone ? 1 : 0);
    if (rookieDeal && seasonsPlayed < 3) { refuses = 'A rookie contract cannot be renegotiated until after his third season.'; refusalKind = 'rookie'; }
    else if (!rookieDeal && left > 2) { refuses = `It is too early for an extension: he still has ${left} seasons left on his deal.`; refusalKind = 'early'; }
  }
  if (!refuses && own && p.tradeRequest) { refuses = 'He has asked for a trade and will not discuss a new contract.'; refusalKind = 'trade-request'; }
  if (!refuses && own && p.holdout) { refuses = 'He is holding out and will not negotiate: meet his demand or he stays away.'; refusalKind = 'holdout'; }
  if (!refuses && own && p.morale < 22 && context !== 'fa') { refuses = 'He is unhappy and intends to test the market.'; refusalKind = 'unhappy'; }
  if (!refuses && p.pers.winner >= 75 && tf.quality < -0.4 && market.capShare >= 0.01 && (!own || context === 'fa')) {
    refuses = 'He wants to play for a contender and does not see one here.'; refusalKind = 'loser';
  }
  const s = offerSummary(terms);
  return { terms, apy: s.apy, guaranteed: s.guaranteed, market, startYear, refuses, refusalKind, notes };
}

// ---------------------------------------------------------------------------------------------------------------
// Offer evaluation
// ---------------------------------------------------------------------------------------------------------------

export interface OfferEvaluation {
  score: number;           // comparable score: risk-weighted money x team factor
  moneyScore: number;
  askScore: number;        // score of his (team-neutral) asking terms
  ratio: number;           // score / askScore
  acceptAt: number;        // ratio at which he signs, given his mood
  accept: boolean;
  verdict: Verdict;
  reply: string;           // what the agent says
  moodDelta: number;
  factors: TeamFactors;
  summary: { total: number; apy: number; guaranteed: number; years: number };
}

function inferContext(state: GameState, p: Player, teamId: string): NegContext {
  const neg = state.negotiations?.[p.id] as NegotiationExt | undefined;
  if (neg?.context && neg.team === teamId) return neg.context;
  if (p.team === teamId && p.contract) return lastContractYear(p.contract) > capYear(state) ? 'extension' : 'resign';
  return 'fa';
}

function agentReply(p: Player, verdict: Verdict, offer: OfferTerms, ask: OfferTerms, f: TeamFactors): string {
  const o = offerSummary(offer), a = offerSummary(ask);
  const gaps: string[] = [];
  if (o.apy < a.apy * 0.97) gaps.push(`the average is short of the ${fmtMoney(a.apy)} a year we are looking for`);
  if (o.guaranteed < a.guaranteed * 0.9) gaps.push(`we need about ${fmtMoney(a.guaranteed)} guaranteed`);
  if (o.years < a.years && p.age >= 29) gaps.push(`${p.first || p.name} wants ${a.years} years of security`);
  if (o.years > a.years + 1 && p.age <= 27) gaps.push(`${offer.years} years ties him up for too long at that price`);
  if (f.role < -0.03) gaps.push('he would not be a starter for you');
  if (f.contender < -0.04) gaps.push('he wants to win');
  const why = gaps.length ? ` ${gaps[0][0].toUpperCase()}${gaps[0].slice(1)}${gaps[1] ? `, and ${gaps[1]}` : ''}.` : '';
  switch (verdict) {
    case 'insulting': return `That offer is insulting. ${p.name} is not going to dignify it with a counter.${why}`;
    case 'far apart': return `We are far apart.${why || ' You will have to come up a long way.'}`;
    case 'getting closer': return `We are getting closer, but it is not there yet.${why}`;
    case 'acceptable': return `That is an acceptable offer. ${p.name} will weigh it against his other options.`;
    default: return `That is a strong offer. If nothing better turns up by the time he decides, ${p.name} will take it.`;
  }
}

/**
 * Score a contract offer from the player's side. The score is one comparable number: the risk-weighted present value of
 * the money (guarantees and early cash count most, plus what he expects to earn in years the offer does not cover)
 * multiplied by the club factor (contender status, scheme fit, depth-chart role, loyalty, morale). It is compared with
 * the score of his asking terms to give a verdict, the agent's reply and a mood change. Accepts a ContractOffer or
 * { team, terms }. Does not mutate.
 */
export function evaluateOffer(state: GameState, pid: string, offer: Pick<ContractOffer, 'team' | 'terms'>, depth?: Record<string, number[]>): OfferEvaluation {
  const p = state.players[pid];
  const neg = state.negotiations?.[pid] as NegotiationExt | undefined;
  const context = inferContext(state, p, offer.team);
  const startYear = offerStartYear(state, p, offer.team);
  const { terms: ask, market } = baseAsk(state, p, context, startYear, neg?.askMult ?? 1);
  const factors = teamFactors(state, p, offer.team, depth);
  const moneyScore = playerScore(p, offer.terms, market, ask.years);
  const askScore = playerScore(p, ask, market, ask.years);
  const mood = neg?.mood ?? 50;
  const acceptAt = MARKET.acceptAt - (mood - 50) * 0.001;
  const score = moneyScore * factors.factor;
  const c = compareScores(score, askScore, acceptAt);
  const temper = 1 + (50 - p.pers.temperament) / 100;
  const moodDelta = Math.round(VERDICT_MOOD[c.verdict] * (VERDICT_MOOD[c.verdict] < 0 ? temper : 1));
  return { score, moneyScore, askScore, ratio: c.ratio, acceptAt, accept: c.accept, verdict: c.verdict, reply: agentReply(p, c.verdict, offer.terms, ask, factors), moodDelta, factors, summary: offerSummary(offer.terms) };
}

// ---------------------------------------------------------------------------------------------------------------
// Market interest
// ---------------------------------------------------------------------------------------------------------------

/** How much a club needs this player, 0-1: uses team.needs when the AI has filled it, else where he would sit on the depth chart. */
function needLevel(state: GameState, p: Player, teamId: string, depth: Record<string, number[]>): number {
  const ovrs = depth[teamId] || [];
  const better = ovrs.filter(o => o >= p.ovr).length;
  const starters = MARKET.starters[p.pos];
  const byDepth = better < starters ? 1 - 0.25 * (better / starters) : better === starters ? 0.3 : 0.06;
  const n = state.teams[teamId]?.needs?.[p.pos];
  return n == null ? byDepth : clamp(0.5 * byDepth + 0.5 * (n / 100) * (better <= starters ? 1 : 0.3), 0, 1);
}

const isOnMarket = (state: GameState, p: Player) => !p.team || p.status === 'FA' || !p.contract || lastContractYear(p.contract) < capYear(state);

function rivalInterest(state: GameState, p: Player, exclude: string): { team: string; level: number }[] {
  const depth = posDepth(state, p.pos, p.id);
  const q = clamp((p.ovr - 62) / 25, 0.1, 1);
  const out: { team: string; level: number }[] = [];
  for (const id in state.teams) {
    if (id === exclude || id === state.userTeam) continue;
    const t = state.teams[id];
    const level = Math.round(100 * needLevel(state, p, id, depth) * q * (0.6 + 0.4 * ((t.gm?.faSpend ?? 50) / 100)));
    if (level >= 25) out.push({ team: id, level });
  }
  return out.sort((a, b) => b.level - a.level).slice(0, 6);
}

/** Market heat for a player, 0 (nobody cares) .. 1 (bidding war): rival interest plus live rival offers. Does not mutate. */
export function marketHeat(state: GameState, pid: string): number {
  const neg = state.negotiations?.[pid];
  const interest = neg?.interest || [];
  const rivals = state.offers.filter(o => o.pid === pid && o.status === 'pending' && !o.byUser).length;
  return clamp(interest.reduce((a, b) => a + b.level, 0) / 300 + 0.2 * rivals, 0, 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Negotiation flow
// ---------------------------------------------------------------------------------------------------------------

/**
 * Start (or refresh) contract talks between a club (default: the user's) and a player. Creates state.negotiations[pid]
 * with the agent's opening demand, a starting mood, any refusal to talk and the rival interest the user is shown.
 * Mutates state.negotiations.
 */
export function openNegotiation(state: GameState, pid: string, context: NegContext, teamId: string = state.userTeam): Negotiation {
  const p = state.players[pid];
  const old = state.negotiations[pid] as NegotiationExt | undefined;
  const askMult = old && !old.closed ? old.askMult : 1;
  const d = playerDemand(state, pid, teamId, context, askMult);
  const onMarket = context !== 'extension' && (context === 'fa' || isOnMarket(state, p));
  const neg: NegotiationExt = {
    pid, demand: d.terms, mood: old && !old.closed ? old.mood : clamp(Math.round(50 + (p.team === teamId ? (p.morale - 50) * 0.3 : 0) + (p.pers.temperament - 50) * 0.1), 20, 80),
    decisionDate: old && !old.closed ? old.decisionDate : null, history: old && !old.closed ? old.history : [],
    interest: onMarket ? rivalInterest(state, p, teamId) : [],
    context, team: teamId, opened: old && !old.closed ? old.opened : state.date, askMult, rounds: old && !old.closed ? old.rounds : 0,
  };
  if (d.refuses) { neg.refusesToTalk = d.refuses; neg.refusalKind = d.refusalKind; }
  if (!neg.history.length) {
    neg.history.push({ date: state.date, who: 'agent', terms: d.terms, text: d.refuses || `${p.name} is looking for ${d.terms.years} year${d.terms.years > 1 ? 's' : ''} at about ${fmtMoney(d.apy)} a year with ${fmtMoney(d.guaranteed)} guaranteed.` });
  }
  state.negotiations[pid] = neg;
  return neg;
}

/** Problems with offer terms (empty = valid): length, minimum salaries, guarantee and void-year limits. Pure. */
export function validateTerms(terms: OfferTerms, exp: number, startYear: number): string | null {
  if (!(terms.years >= 1 && terms.years <= 6) || Math.floor(terms.years) !== terms.years) return 'Contracts run from one to six years.';
  if ((terms.salaries?.length || 0) < terms.years) return 'A base salary is needed for every year.';
  for (let i = 0; i < terms.years; i++) {
    const min = minimumSalary(exp + i, startYear + i);
    if (terms.salaries[i] < min - 0.0006) return `The year ${i + 1} salary is below the ${fmtMoney(min, 3)} minimum.`;
  }
  if (terms.signingBonus < 0 || (terms.rosterBonus || []).some(b => b < 0) || terms.incentives < 0) return 'Bonuses cannot be negative.';
  if (terms.gtdYears < 0 || terms.gtdYears > terms.years) return 'Guaranteed years cannot exceed the contract length.';
  if (terms.voidYears < 0 || terms.years + terms.voidYears > 5 && terms.voidYears > 0) return 'Void years cannot stretch the proration beyond five years.';
  return null;
}

export interface PendingOfferCap { offerId: string; pid: string; year: number; capHit: number }

/** First-year cap charge of each pending offer a club has out, with the league year it would land in. Does not mutate. */
export function pendingOfferCapDetail(state: GameState, teamId: string): PendingOfferCap[] {
  const out: PendingOfferCap[] = [];
  for (const o of state.offers) {
    if (o.team !== teamId || o.status !== 'pending' || o.kind === 'staff') continue;
    const p = state.players[o.pid];
    if (!p) continue;
    const year = offerStartYear(state, p, teamId);
    out.push({ offerId: o.id, pid: o.pid, year, capHit: capHit(contractFromOffer(o.terms, year, expAt(state, p, year)), year) });
  }
  return out;
}

/** Cap space tied up in a club's pending offers for a league year (default: current): the sum of their first-year cap hits. Does not mutate. */
export function pendingOfferCap(state: GameState, teamId: string, year: number = capYear(state)): number {
  return r3(pendingOfferCapDetail(state, teamId).reduce((a, b) => a + (b.year === year ? b.capHit : 0), 0));
}

export interface SubmitResult { ok: boolean; reason?: string; offer?: ContractOffer; evaluation?: OfferEvaluation; decisionDate?: string | null }

function decisionDelay(state: GameState, pid: string, quick: boolean): number {
  return quick ? 1 : 1 + Math.round(marketHeat(state, pid) * 4);
}

/**
 * Put an offer to a player (default club: the user's). Checks the terms and that the first-year cap hit fits under the
 * cap together with the club's other pending offers, withdraws the club's previous offer to him, records the new one in
 * state.offers as pending (or rejected at once if insulting), logs both sides in the negotiation history, moves his mood
 * and sets a decision date 1-5 days out (longer when the market for him is hot) unless one is already running.
 * Mutates state.offers and state.negotiations.
 */
export function submitOffer(state: GameState, pid: string, terms: OfferTerms, teamId: string = state.userTeam, force = false): SubmitResult {
  const p = state.players[pid];
  if (!p) return { ok: false, reason: 'Unknown player.' };
  let neg = state.negotiations[pid] as NegotiationExt | undefined;
  if (!neg || neg.closed || (neg.team !== teamId && teamId === state.userTeam)) neg = openNegotiation(state, pid, inferContext(state, p, teamId), teamId) as NegotiationExt;
  const mine = neg.team === teamId;
  if (mine && neg.refusesToTalk && !force) return { ok: false, reason: neg.refusesToTalk };
  if (p.team && p.team !== teamId && !isOnMarket(state, p)) return { ok: false, reason: 'He is under contract with another club.' };
  const startYear = offerStartYear(state, p, teamId);
  const exp = expAt(state, p, startYear);
  const bad = validateTerms(terms, exp, startYear);
  if (bad) return { ok: false, reason: bad };
  const hit = capHit(contractFromOffer(terms, startYear, exp), startYear);
  const held = r3(pendingOfferCapDetail(state, teamId).reduce((a, x) => a + (x.year === startYear && x.pid !== pid ? x.capHit : 0), 0));
  const room = capRoomAfter(state, teamId, hit, startYear) - held;
  if (room < -0.0005) return { ok: false, reason: `Not enough cap space: this offer needs ${fmtMoney(-room, 2)} more room in ${startYear}${held > 0 ? ' (other pending offers are holding space)' : ''}.` };
  for (const o of state.offers) if (o.pid === pid && o.team === teamId && o.status === 'pending') o.status = 'withdrawn';
  const offer: ContractOffer = { id: nextId(state, 'o'), pid, team: teamId, terms, date: state.date, kind: neg.context === 'fa' ? 'fa' : 'extension', status: 'pending' };
  if (teamId === state.userTeam) offer.byUser = true;
  const ev = evaluateOffer(state, pid, offer);
  offer.score = ev.score;
  state.offers.push(offer);
  if (mine) {
    const s = ev.summary;
    neg.history.push({ date: state.date, who: 'you', terms, text: `Offered ${s.years} year${s.years > 1 ? 's' : ''}, ${fmtMoney(s.total)} (${fmtMoney(s.apy)} a year, ${fmtMoney(s.guaranteed)} guaranteed).` });
    neg.history.push({ date: state.date, who: 'agent', text: ev.reply });
    neg.mood = clamp(neg.mood + ev.moodDelta, 0, 100);
    if (neg.mood <= 5 && !neg.refusesToTalk) { neg.refusesToTalk = `${p.name}'s agent has broken off talks.`; neg.refusalKind = 'broke-off'; }
  }
  if (ev.verdict === 'insulting') { offer.status = 'rejected'; return { ok: true, offer, evaluation: ev, decisionDate: neg.decisionDate }; }
  if (!neg.decisionDate || neg.decisionDate < state.date) neg.decisionDate = addDays(state.date, decisionDelay(state, pid, ev.verdict === 'take it now'));
  return { ok: true, offer, evaluation: ev, decisionDate: neg.decisionDate };
}

/**
 * Rival clubs bid for a player who is on the market (no contract for the current league year). Call once a day per
 * player being negotiated with. Each AI club bids with a probability that grows with its need at the position and its
 * GM's faSpend, if the deal fits under its cap; clubs already in may raise when they are being outbid. New offers go to
 * state.offers (pending), the interest list is refreshed and a decision date is set if none is running.
 * Needs an open negotiation; pass `autoOpen` to create one flagged `ai` for players the user is not talking to.
 * Advances the RNG. Returns the offers made or raised today.
 */
export function aiCompetingOffers(state: GameState, pid: string, opts: { autoOpen?: boolean } = {}): ContractOffer[] {
  const p = state.players[pid];
  if (!p || !isOnMarket(state, p)) return [];
  let neg = state.negotiations[pid] as NegotiationExt | undefined;
  if (!neg || neg.closed) {
    if (!opts.autoOpen) return [];
    neg = openNegotiation(state, pid, 'fa', (p as PlayerFaExt).lastTeam || p.team || '') as NegotiationExt;
    neg.ai = true; delete neg.refusesToTalk; delete neg.refusalKind;
  }
  const cy = capYear(state);
  const market = marketValue(state, p, cy);
  const exp = expAt(state, p, cy);
  const min = minimumSalary(exp, cy);
  const cheap = market.apy <= min * 1.1;
  const depth = posDepth(state, p.pos, pid);
  const pending = state.offers.filter(o => o.pid === pid && o.status === 'pending');
  const made: ContractOffer[] = [];
  const quality = clamp((p.ovr - 60) / 25, 0.15, 1);
  let best = 0;
  for (const o of pending) best = Math.max(best, evaluateOffer(state, pid, o, depth).score);
  for (const teamId of shuffle(state, Object.keys(state.teams))) {
    if (teamId === state.userTeam) continue;
    const team = state.teams[teamId];
    const spend = (team.gm?.faSpend ?? 50) / 100;
    const need = needLevel(state, p, teamId, depth);
    const mineOffer = pending.find(o => o.team === teamId);
    if (mineOffer) {
      const cur = evaluateOffer(state, pid, mineOffer, depth);
      const apyNow = offerSummary(mineOffer.terms).apy;
      if (cur.score < best * 0.995 && apyNow < market.apy * (1.05 + 0.2 * spend) && chance(state, 0.2 + 0.3 * need)) {
        const terms = scaleTerms(mineOffer.terms, 1.03 + 0.04 * spend, exp, cy);
        const hit = capHit(contractFromOffer(terms, cy, exp), cy);
        if (capRoomAfter(state, teamId, hit, cy) - pendingOfferCap(state, teamId, cy) + capHit(contractFromOffer(mineOffer.terms, cy, exp), cy) < 0.5) continue;
        mineOffer.terms = terms; mineOffer.date = state.date; mineOffer.score = evaluateOffer(state, pid, mineOffer, depth).score;
        best = Math.max(best, mineOffer.score);
        made.push(mineOffer);
      }
      continue;
    }
    if (pending.length + made.length >= 5) continue;
    if (!chance(state, 0.2 * need * (0.5 + spend) * (cheap ? 0.45 : 0.5 + 0.5 * quality))) continue;
    const tf = teamFactors(state, p, teamId, depth);
    if (p.pers.winner >= 75 && tf.quality < -0.4 && !cheap && pending.length) continue;
    const mult = clamp(0.82 + 0.2 * spend + 0.08 * need + randNorm(state, 0, 0.04), 0.75, 1.3);
    const terms = cheap ? buildTerms(min, 1, 0, exp, cy) : buildTerms(Math.max(min, market.apy * mult), market.years, market.gtdShare, exp, cy);
    const hit = capHit(contractFromOffer(terms, cy, exp), cy);
    if (capRoomAfter(state, teamId, hit, cy) - pendingOfferCap(state, teamId, cy) < 0.5) continue;
    const offer: ContractOffer = { id: nextId(state, 'o'), pid, team: teamId, terms, date: state.date, kind: 'fa', status: 'pending' };
    offer.score = evaluateOffer(state, pid, offer, depth).score;
    best = Math.max(best, offer.score);
    state.offers.push(offer); made.push(offer);
  }
  if (made.length) {
    const byTeam: Record<string, number> = {};
    for (const i of neg.interest) byTeam[i.team] = i.level;
    for (const o of made) byTeam[o.team] = 100;
    neg.interest = Object.keys(byTeam).map(team => ({ team, level: byTeam[team] })).sort((a, b) => b.level - a.level).slice(0, 8);
    if (!neg.decisionDate) neg.decisionDate = addDays(state.date, decisionDelay(state, pid, false));
  }
  return made;
}

/**
 * Sign an accepted (or any) offer: builds the contract and attaches it to the player. If the offering club still has him
 * under contract the new deal becomes player.extension (it starts when the current one ends); otherwise it becomes
 * player.contract, he joins the club (team, status 'A'), and a 'fa-sign' transaction with the compensatory-pick payload
 * is recorded. Marks the offer accepted, rejects his other pending offers, closes the negotiation and ends a holdout.
 * Mutates the player, state.offers, state.negotiations and state.transactions. Does not touch depth charts.
 */
export function signOffer(state: GameState, offer: ContractOffer): void {
  const p = state.players[offer.pid] as PlayerFaExt;
  if (!p) return;
  const startYear = offerStartYear(state, p, offer.team);
  const contract = contractFromOffer(offer.terms, startYear, expAt(state, p, startYear));
  const s = offerSummary(offer.terms);
  const teamName = state.teams[offer.team]?.name || offer.team;
  if (p.contract && p.team === offer.team && lastContractYear(p.contract) >= capYear(state)) {
    p.extension = contract;
    state.transactions.push({ date: state.date, team: offer.team, kind: 'extension', pids: [p.id], text: `${p.name} agrees to a ${s.years}-year, ${fmtMoney(s.total)} extension with ${teamName}` });
  } else {
    const from = p.team ?? p.lastTeam ?? null;
    const faType = p.faStatus || (from ? playerFreeAgentType(state, p.id) : 'SFA');
    p.contract = contract; delete p.extension;
    if (p.team !== offer.team) { p.team = offer.team; p.yearsWithTeam = 0; p.acquired = 'FA'; }
    if (p.status === 'FA' || p.status === 'PS') p.status = 'A';
    p.lastTeam = offer.team; delete p.faStatus;
    recordFaSign(state, { pid: p.id, pos: p.pos, from, to: offer.team, apy: s.apy, years: s.years, total: s.total, faType, leagueYear: startYear });
  }
  p.holdout = false;
  p.morale = clamp(p.morale + 8, 0, 100);
  for (const o of state.offers) if (o.pid === offer.pid && o.status === 'pending' && o !== offer) o.status = 'rejected';
  offer.status = 'accepted';
  const neg = state.negotiations[offer.pid] as NegotiationExt | undefined;
  if (neg) {
    neg.closed = offer.team; neg.decisionDate = null;
    neg.history.push({ date: state.date, who: 'agent', terms: offer.terms, text: `${p.name} has agreed to terms with ${teamName}: ${s.years} year${s.years > 1 ? 's' : ''}, ${fmtMoney(s.total)}.` });
    if (neg.ai) delete state.negotiations[offer.pid];
  }
}

export interface DecisionResult {
  status: 'none' | 'waiting' | 'accepted' | 'counter' | 'closed';
  offer?: ContractOffer;      // the accepted offer
  demand?: OfferTerms;        // his new demand after a counter
  text?: string;
}

function refreshDemand(state: GameState, neg: NegotiationExt) {
  if (!neg.team || !state.teams[neg.team]) return;
  neg.demand = playerDemand(state, neg.pid, neg.team, neg.context, neg.askMult).terms;
}

/**
 * Let the player decide. Before his decision date nothing happens ('waiting'). On or after it he takes the pending offer
 * with the best score if it meets his floor (signed at once via signOffer unless `sign: false`); otherwise he asks for
 * more ('counter'): hopeless offers are rejected, his asking price drifts up when several clubs are bidding and down
 * when the market is drying up, and a new decision date is set. With no offers at all his price slips every few days.
 * Call daily for every open negotiation. Mutates offers, the negotiation and (on signing) the player.
 */
export function resolveDecision(state: GameState, pid: string, opts: { sign?: boolean } = {}): DecisionResult {
  const neg = state.negotiations[pid] as NegotiationExt | undefined;
  const p = state.players[pid];
  if (!neg || !p) return { status: 'none' };
  if (neg.closed) return { status: 'closed' };
  const pending = state.offers.filter(o => o.pid === pid && o.status === 'pending');
  const floorMult = Math.max(0.7, minimumSalary(p.exp, capYear(state)) / Math.max(0.001, marketValue(state, p).apy));
  if (!pending.length) {
    neg.decisionDate = null;
    if (isOnMarket(state, p) && daysBetween(neg.lastDrift || neg.opened, state.date) >= 5 && neg.askMult > floorMult) {
      neg.askMult = Math.max(floorMult, neg.askMult * 0.96); neg.lastDrift = state.date; refreshDemand(state, neg);
    }
    return { status: 'none' };
  }
  if (neg.decisionDate && state.date < neg.decisionDate) return { status: 'waiting' };
  const depth = posDepth(state, p.pos, pid);
  const evs = pending.map(o => ({ o, ev: evaluateOffer(state, pid, o, depth) })).sort((a, b) => b.ev.score - a.ev.score);
  for (const e of evs) e.o.score = e.ev.score;
  const top = evs[0];
  if (top.ev.accept) {
    if (opts.sign !== false) signOffer(state, top.o);
    else { top.o.status = 'accepted'; neg.decisionDate = null; }
    return { status: 'accepted', offer: top.o, text: `${p.name} accepts the offer from ${state.teams[top.o.team]?.name || top.o.team}.` };
  }
  const rivals = pending.filter(o => o.team !== neg.team).length;
  const drift = rivals >= 2 ? 1.03 : rivals === 1 ? 0.99 : 0.95;
  neg.askMult = clamp(neg.askMult * drift, floorMult, 1.25);
  neg.rounds++; neg.lastDrift = state.date;
  for (const e of evs) if (e.ev.ratio < e.ev.acceptAt * 0.8) e.o.status = 'rejected';
  refreshDemand(state, neg);
  neg.decisionDate = addDays(state.date, 1 + Math.round(marketHeat(state, pid) * 2));
  const d = offerSummary(neg.demand);
  const text = drift > 1
    ? `${p.name} has several clubs bidding and is not ready to sign. His price is now about ${fmtMoney(d.apy)} a year.`
    : `None of the offers meets what ${p.name} wants. He would sign for about ${fmtMoney(d.apy)} a year with ${fmtMoney(d.guaranteed)} guaranteed.`;
  neg.history.push({ date: state.date, who: 'agent', terms: neg.demand, text });
  return { status: 'counter', demand: neg.demand, text };
}

/**
 * Offer the player exactly what he is asking for (default club: the user's). Works even when he refuses to negotiate
 * because of a holdout. If no rival offer scores better he signs at once; otherwise the offer waits for his decision
 * date. Mutates like submitOffer / signOffer.
 */
export function meetDemand(state: GameState, pid: string, teamId: string = state.userTeam): SubmitResult & { signed: boolean } {
  let neg = state.negotiations[pid] as NegotiationExt | undefined;
  const p = state.players[pid];
  if (!p) return { ok: false, reason: 'Unknown player.', signed: false };
  if (!neg || neg.closed || neg.team !== teamId) neg = openNegotiation(state, pid, inferContext(state, p, teamId), teamId) as NegotiationExt;
  if (neg.refusesToTalk && neg.refusalKind !== 'holdout') return { ok: false, reason: neg.refusesToTalk, signed: false };
  refreshDemand(state, neg);
  const res = submitOffer(state, pid, neg.demand, teamId, true);
  if (!res.ok || !res.offer || res.offer.status !== 'pending') return { ...res, signed: false };
  const depth = posDepth(state, p.pos, pid);
  const mine = evaluateOffer(state, pid, res.offer, depth);
  const beaten = state.offers.some(o => o.pid === pid && o.status === 'pending' && o !== res.offer && evaluateOffer(state, pid, o, depth).score > mine.score);
  if (beaten) return { ...res, signed: false };
  signOffer(state, res.offer);
  return { ...res, decisionDate: null, signed: true };
}
