// Salary cap engine: cap hits, team cap sheets, releases, trades, restructures, tags, tenders,
// rookie scale, minimum salaries, free-agent classes and compensatory picks.
//
// Modelled on the 2020 NFL CBA. Money is in $ millions. Every dollar table lives in CAP_TABLES below
// (2026 league-year figures) so it can be corrected in one place; later years scale with capGrowth().
//
// Deliberate simplifications (also listed in the worker report):
//  - Signing bonuses are assumed paid in cash in the signing year; option-bonus cash is approximated by its proration.
//  - A post-June 1 *designation* applies its cap split immediately (the real cap relief only arrives on June 2).
//  - Incentives: only ContractYear.incentives (likely to be earned) count; no year-end netting of earned/unearned.
//  - Offset language is ignored: guaranteed salary always stays as dead money.
//  - Top 51: the 51 largest cap numbers count in full, everyone else counts only bonus proration.
//  - Void years: when a contract expires into void years, the remaining proration accelerates into the first void year.
//  - Minimum salaries follow the CBA schedule through 2030 (+$45K a year), then keep the same step.
//  - Rookie scale, RFA tenders and fifth-year option tables are anchored on published 2026 figures and interpolated.
//  - Compensatory picks use APY-share-of-cap round cut-offs instead of the league's secret percentile formula.

import type { Contract, ContractYear, DraftPick, GameState, OfferTerms, Player, Pos, Team, Transaction } from './types';
import { leagueYear } from './util';

// ---------------------------------------------------------------------------------------------------------------
// Dollar tables (all 2026 league year, $M). Correct here.
// ---------------------------------------------------------------------------------------------------------------

/** Tag / option position groups used by the league (all offensive linemen share one number, K and P share one). */
export type TagGroup = 'QB' | 'RB' | 'WR' | 'TE' | 'OL' | 'DE' | 'DT' | 'LB' | 'CB' | 'S' | 'KP';
export const TAG_GROUP: Record<Pos, TagGroup> = {
  QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', OT: 'OL', OG: 'OL', C: 'OL', EDGE: 'DE', DT: 'DT', LB: 'LB', CB: 'CB', S: 'S', K: 'KP', P: 'KP', LS: 'KP',
};

export const CAP_TABLES = {
  /** League year the tables are quoted for. */
  baseYear: 2026,
  /** 2026 salary cap per club (used only if state.capByYear lacks the year). */
  cap: 301.2,
  /** Assumed yearly cap growth when a year is missing from state.capByYear. */
  fallbackGrowth: 1.07,
  /** Minimum base salary by credited seasons, 2026 (CBA Art. 26). Index = credited seasons, last entry = 7+. */
  minSalary: [0.885, 1.005, 1.075, 1.145, 1.215, 1.215, 1.215, 1.3],
  /** CBA schedule: every minimum rises by this much each league year (through 2030; we keep the step afterwards). */
  minSalaryStep: 0.045,
  /** Practice squad: weekly pay x 18 weeks. Fixed rate for players with <= 2 accrued seasons; veterans negotiate inside a band. */
  psWeekly: 0.01375, psVetWeeklyMin: 0.01835, psVetWeeklyMax: 0.02285, psWeeklyStep: 0.00075, psWeeks: 18,
  /** Veteran salary benefit: 4+ credited seasons, 1-year deal at the minimum, extra pay up to this; cap charge at the 2-year minimum. */
  vsbMinExp: 4, vsbChargedAtExp: 2, vsbMaxBonus: 0.1875,
  /** Non-exclusive franchise tag by group, 2026 (official; OL/DE/DT/CB figures were published rounded to $0.1M). */
  franchise: { QB: 43.895, RB: 14.293, WR: 27.298, TE: 15.045, OL: 25.8, DE: 24.4, DT: 27.1, LB: 26.865, CB: 21.1, S: 20.149, KP: 6.649 } as Record<TagGroup, number>,
  /** Transition tag by group, 2026. */
  transition: { QB: 37.833, RB: 11.323, WR: 23.852, TE: 12.687, OL: 23.4, DE: 21.5, DT: 22.5, LB: 21.9, CB: 18.1, S: 16.012, KP: 6.005 } as Record<TagGroup, number>,
  /** A tag is never less than this multiple of the player's prior-year salary (cap number). */
  tagPriorSalaryMult: 1.2,
  /** Restricted free agent tenders, 2026 (nfl.com free agency Q&A; another league page lists $8.107M / $5.811M / $3.547M). */
  rfa: { first: 8.046, second: 5.767, original: 3.674, rofr: 3.52 },
  /** An RFA tender is never less than this multiple of the prior-year base salary. */
  rfaPriorSalaryMult: 1.1,
  /**
   * Fifth-year option, lower two tiers, for options decided in 2026 (paid in 2027). The upper tiers equal the transition
   * tag (one Pro Bowl) and the franchise tag (two or more) of the decision year. Published: QB playing time 25.904,
   * DE basic 14.475, LB basic 13.8, WR 18.0, TE basic ~8.15; the rest are estimates (about 65% / 72% of the transition tag).
   */
  fifthYear: {
    basic: { QB: 23.2, RB: 7.3, WR: 16.4, TE: 8.15, OL: 15.2, DE: 14.475, DT: 14.6, LB: 13.8, CB: 11.8, S: 10.4, KP: 3.9 } as Record<TagGroup, number>,
    playtime: { QB: 25.904, RB: 8.1, WR: 18.0, TE: 9.1, OL: 16.85, DE: 15.5, DT: 16.2, LB: 15.2, CB: 13.0, S: 11.5, KP: 4.3 } as Record<TagGroup, number>,
  },
  /** Offence/defence snaps a full-time player sees in a 17-game season (used to turn snap counts into a share). */
  fullSeasonSnaps: 1080,
  /**
   * Rookie scale, 2026 draft: [overall pick, four-year total]. Log-interpolated between anchors.
   * Published anchors: #1 57.27, #4 51.1, #16 21.44, #32 16.78, #100 ~6.6, picks after #100 between ~4.4 and 5.6.
   * The rest follow the shape of the 2025 scale.
   */
  rookieTotal: [
    [1, 57.27], [2, 54.9], [3, 53.5], [4, 51.1], [5, 47.8], [6, 42.0], [7, 37.3], [8, 33.0], [9, 32.0], [10, 29.5], [12, 26.2], [14, 24.2], [16, 21.44],
    [20, 19.2], [24, 18.1], [28, 17.3], [32, 16.78], [33, 14.0], [40, 11.9], [48, 10.0], [56, 8.8], [64, 8.1], [65, 7.7], [80, 7.2], [100, 6.6],
    [101, 5.6], [138, 5.15], [176, 4.8], [216, 4.6], [257, 4.47],
  ] as [number, number][],
  /** Last overall pick of each round in a typical draft with compensatory picks (round 1..7). */
  roundEnds: [32, 64, 100, 138, 176, 216, 257],
  /** Picks up to this one are built with the 25%-rule shape (year-one cap number = total / 5.5); later picks get minimum salaries plus a bonus. */
  rookie25RuleThrough: 100,
  /** Second-round picks up to this one get a fully guaranteed deal (2025-26 practice). */
  rookieFullGtdThrough: 48,
  /** Typical undrafted free agent signing bonus. */
  udfaBonus: 0.015,
  /** Maximum years a signing bonus can be prorated over. */
  maxProration: 5,
  /** Post-June 1 designations per club per league year. */
  june1Designations: 2,
  /** Compensatory picks: minimum APY share of the cap for rounds 3..7, per-club and league limits, signing cut-off (month-day). */
  comp: { roundShare: [0.06, 0.043, 0.029, 0.016, 0.0075], maxPerTeam: 4, maxLeague: 32, cutoff: '05-01' },
  /** Roster counts. */
  top51: 51,
};

// ---------------------------------------------------------------------------------------------------------------
// Local extensions of shared types (requested additions to types.ts are listed in the report)
// ---------------------------------------------------------------------------------------------------------------

/** Contract with the extra flags this module stores (plain JSON, safe to keep on Player.contract). */
export interface ContractExt extends Contract {
  vsb?: boolean;                                         // veteran salary benefit: base charged at the 2-year minimum
  tender?: 'first' | 'second' | 'original' | 'rofr';     // RFA tender level
  nltbe?: number;                                        // not-likely-to-be-earned incentives per year (do not count)
}
/** Team with the extra bookkeeping this module stores. */
export interface TeamCapExt extends Team { june1Used?: Record<string, number> }

/** Payload this module expects on a state.transactions entry of kind 'fa-sign' (see recordFaSign). */
export interface FaSignPayload {
  pid: string; pos: Pos;
  from: string | null;          // club he last played for (null = was a street free agent with no former club)
  to: string;                   // signing club
  apy: number; years: number; total: number;
  faType: 'UFA' | 'RFA' | 'ERFA' | 'SFA';   // SFA = street free agent (was released), never counts for compensatory picks
  leagueYear: number;           // league year of the signing
}
export interface FaSignTransaction extends Transaction { kind: 'fa-sign'; payload: FaSignPayload }

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const sumBy = <T>(a: T[], f: (t: T) => number) => a.reduce((s, t) => s + f(t), 0);

// ---------------------------------------------------------------------------------------------------------------
// Years, growth, minimum salaries
// ---------------------------------------------------------------------------------------------------------------

/** League (cap) year of the current date. */
export const capYear = (state: GameState) => leagueYear(state.date);

/** Salary cap per club for a league year; extrapolates past the last year in state.capByYear. */
export function leagueCap(state: GameState, year: number): number {
  const c = state.capByYear?.[year];
  if (c) return c;
  const known = Object.keys(state.capByYear || {}).map(Number).sort((a, b) => a - b);
  if (!known.length) return CAP_TABLES.cap * CAP_TABLES.fallbackGrowth ** (year - CAP_TABLES.baseYear);
  const last = known[known.length - 1], first = known[0];
  if (year > last) return state.capByYear[last] * CAP_TABLES.fallbackGrowth ** (year - last);
  return state.capByYear[first] / CAP_TABLES.fallbackGrowth ** (first - year);
}

/** Growth factor applied to the 2026 dollar tables for another league year: cap(year) / cap(2026). */
export function capGrowth(state: GameState, year: number): number {
  return leagueCap(state, year) / leagueCap(state, CAP_TABLES.baseYear);
}

/** Minimum base salary for a player with `exp` credited seasons in league year `year` (CBA schedule, +$45K per year). Pure. */
export function minimumSalary(exp: number, year: number): number {
  const t = CAP_TABLES.minSalary;
  const base = t[Math.max(0, Math.min(t.length - 1, Math.floor(exp)))];
  return r3(base + CAP_TABLES.minSalaryStep * (year - CAP_TABLES.baseYear));
}

/** Practice squad salary for a full season (weekly rate x 18). Veterans (3+ seasons) get the bottom of the veteran band. */
export function practiceSquadSalary(exp: number, year: number): number {
  const step = CAP_TABLES.psWeeklyStep * (year - CAP_TABLES.baseYear);
  const wk = (exp > 2 ? CAP_TABLES.psVetWeeklyMin : CAP_TABLES.psWeekly) + step;
  return Math.round(wk * CAP_TABLES.psWeeks * 1e4) / 1e4;
}

// ---------------------------------------------------------------------------------------------------------------
// Cap hit of one contract
// ---------------------------------------------------------------------------------------------------------------

export interface CapHitBreakdown {
  year: number; base: number; proration: number; roster: number; workout: number; option: number; incentives: number;
  vsbCredit: number;      // cap relief from the veteran salary benefit (already taken out of `total`)
  voidAccel: number;      // proration of later void years pulled into this (first) void year
  void: boolean; total: number;
}

const yearOf = (c: Contract | undefined, year: number) => c?.years.find(y => y.y === year);
/** Last real (non-void) league year of a contract. */
export const lastContractYear = (c: Contract) => { let m = -Infinity; for (const y of c.years) if (!y.void && y.y > m) m = y.y; return m === -Infinity ? c.signed : m; };
const firstVoidYear = (c: Contract) => { let m = Infinity; for (const y of c.years) if (y.void && y.y < m) m = y.y; return m; };
/** True for a drafted or undrafted player's first NFL contract (the pack's `rookie` flag misses the top picks). */
export const isRookieDeal = (p: Player) => !!p.contract && (p.contract.rookie || (!!p.draft && p.draft.year === p.contract.signed && p.contract.source !== 'ps' && p.contract.source !== 'estimated-minimum'));
const isPsDeal = (p: Player) => p.status === 'PS' || p.contract?.source === 'ps';

/**
 * Cap charge of a contract in a league year, split into its parts.
 * Real years: base + signing-bonus proration + roster + workout + option proration (+ likely incentives).
 * Void years: only proration; unless `scheduled` is set, all remaining void-year proration lands in the first void year
 * (that is what happens when the deal expires) and later void years are 0.
 * A veteran-salary-benefit deal is charged at the 2-year minimum instead of the real base. Pure.
 */
export function capHitBreakdown(contract: Contract, year: number, opts: { scheduled?: boolean; simple?: boolean } = {}): CapHitBreakdown {
  const out: CapHitBreakdown = { year, base: 0, proration: 0, roster: 0, workout: 0, option: 0, incentives: 0, vsbCredit: 0, voidAccel: 0, void: false, total: 0 };
  const y = yearOf(contract, year);
  if (!y) return out;
  if (y.void) {
    out.void = true; out.proration = y.pro; out.option = y.option;
    if (!opts.scheduled) {
      if (firstVoidYear(contract) === year) { for (const o of contract.years) if (o.void && o.y > year) out.voidAccel += o.pro + o.option; }
      else { out.proration = 0; out.option = 0; }
    }
    out.total = r3(out.proration + out.option + out.voidAccel);
    return out;
  }
  out.base = y.base; out.proration = y.pro; out.roster = y.roster; out.workout = y.workout; out.option = y.option;
  if (!opts.simple) {
    out.incentives = y.incentives || 0;
    if ((contract as ContractExt).vsb) out.vsbCredit = Math.max(0, r3(y.base - minimumSalary(CAP_TABLES.vsbChargedAtExp, year)));
  }
  out.total = r3(out.base + out.proration + out.roster + out.workout + out.option + out.incentives - out.vsbCredit);
  return out;
}

/** Cap hit of a contract in a league year (see capHitBreakdown). Pure. */
export function capHit(contract: Contract, year: number, opts: { scheduled?: boolean; simple?: boolean } = {}): number {
  return capHitBreakdown(contract, year, opts).total;
}

/**
 * Cash paid under a contract in a league year: base + roster + workout + incentives, the whole signing bonus in the
 * signing year, and option-bonus cash approximated by its proration. Void years pay nothing. Pure.
 */
export function cashPaid(contract: Contract, year: number): number {
  const y = yearOf(contract, year);
  let cash = 0;
  if (y && !y.void) cash += y.base + y.roster + y.workout + y.option + (y.incentives || 0);
  if (contract.signed === year) cash += sumBy(contract.years, o => o.pro);
  return r3(cash);
}

/** Cap charge of a player (current contract plus any agreed extension) in a league year. Pure. */
export function playerCapHit(p: Player, year: number, simple = false): number {
  let hit = 0;
  if (p.contract) hit += capHit(p.contract, year, { scheduled: !!p.extension, simple });
  if (p.extension) hit += capHit(p.extension, year, { simple });
  return r3(hit);
}

/** All contract years of a player from `fromYear` on, current deal first, then the extension (live references). */
function schedule(p: Player, fromYear: number): ContractYear[] {
  const ys: ContractYear[] = [];
  if (p.contract) for (const y of p.contract.years) if (y.y >= fromYear) ys.push(y);
  if (p.extension) for (const y of p.extension.years) if (y.y >= fromYear) ys.push(y);
  return ys.sort((a, b) => a.y - b.y);
}

// ---------------------------------------------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------------------------------------------

const OFFSEASON_PHASES = ['FREE_AGENCY', 'PRE_DRAFT', 'DRAFT', 'POST_DRAFT', 'CAMP'];

/** True when the top-51 rule applies to `year`: from the start of that league year until Week 1 (and for any future year). */
export function isTop51Period(state: GameState, year: number): boolean {
  if (!state.settings.fullCapRules) return false;
  const cy = capYear(state);
  if (year !== cy) return year > cy;
  return OFFSEASON_PHASES.includes(state.phase);
}

/** Share of this year's base salary already paid (0 in the offseason, (week-1)/18 in the regular season, 1 afterwards). */
export function earnedShare(state: GameState, year: number): number {
  const cy = capYear(state);
  if (year < cy) return 1;
  if (year > cy || OFFSEASON_PHASES.includes(state.phase)) return 0;
  if (state.phase === 'REGULAR') return Math.max(0, Math.min(1, ((state.week || 1) - 1) / CAP_TABLES.psWeeks));
  return 1;
}

/** True once June 1 of the current league year has passed (moves are then automatically "post-June 1"). */
export const afterJune1 = (state: GameState) => state.date >= `${capYear(state)}-06-02`;

// ---------------------------------------------------------------------------------------------------------------
// Team cap sheet
// ---------------------------------------------------------------------------------------------------------------

export interface CapRow { pid: string; name: string; pos: Pos; status: string; hit: number; proration: number; counted: number; inTop51: boolean }
export interface TeamCapSummary {
  team: string; year: number;
  cap: number;              // league cap for the year
  rollover: number;         // carried over from the previous year
  adjustments: number;      // team.capAdjust
  limit: number;            // cap + rollover + adjustments
  top51: boolean;           // whether the top-51 rule is in force for this view
  rosterCount: number;      // contracts counted in the player pool (practice squad excluded)
  activeCommit: number;     // cap charges of the counted active/reserve contracts (top 51 only, in the offseason)
  outside51Proration: number; // bonus proration of contracts outside the top 51 (offseason only)
  injuredReserve: number;   // part of activeCommit owed to IR/PUP/suspended players (information only)
  practiceSquad: number;    // practice squad pay
  voidCharges: number;      // void-year proration of expired deals falling in this year
  deadMoney: number;        // team.deadMoney for the year plus voidCharges
  commitments: number;      // everything charged: activeCommit + outside51Proration + practiceSquad + deadMoney
  space: number;            // limit - commitments
  cutoff51: number;         // cap hit of the 51st contract (what a new signing displaces in the offseason), else 0
  cash: number;             // cash owed to players this year
  rows: CapRow[];           // every contract, largest hit first
}

const COUNTED = ['A', 'PS', 'IR', 'PUP', 'SUSP'];

/**
 * Cap sheet of a club for a league year (default: the current one). Does not mutate.
 * With settings.fullCapRules the top-51 rule applies from the start of the league year to Week 1 (and to any future
 * year): the 51 largest cap numbers count in full, the rest only their bonus proration; in season every contract counts,
 * including injured reserve and the practice squad. Dead money always counts. With fullCapRules off every contract counts
 * all year (hit = salary + proration) and there is no veteran salary benefit.
 * `opts.top51` forces the rule on or off.
 */
export function teamCapSummary(state: GameState, teamId: string, year: number = capYear(state), opts: { top51?: boolean } = {}): TeamCapSummary {
  const team = state.teams[teamId] as TeamCapExt;
  const simple = !state.settings.fullCapRules;
  const top51 = opts.top51 ?? isTop51Period(state, year);
  const rows: CapRow[] = [];
  let cash = 0, voidCharges = 0, practiceSquad = 0;
  for (const pid in state.players) {
    const p = state.players[pid];
    if (p.team !== teamId || !COUNTED.includes(p.status) || (!p.contract && !p.extension)) continue;
    let hit = 0, pro = 0, vc = 0;
    for (const [c, scheduled] of [[p.contract, !!p.extension], [p.extension, false]] as [Contract | undefined, boolean][]) {
      if (!c) continue;
      const b = capHitBreakdown(c, year, { scheduled, simple });
      if (b.void && !scheduled) vc += b.total; else { hit += b.total; pro += b.proration + b.option; }
      cash += cashPaid(c, year);
    }
    voidCharges += vc;
    if (hit <= 0) continue;
    if (isPsDeal(p)) { practiceSquad += hit; rows.push({ pid, name: p.name, pos: p.pos, status: p.status, hit: r3(hit), proration: 0, counted: r3(hit), inTop51: false }); continue; }
    rows.push({ pid, name: p.name, pos: p.pos, status: p.status, hit: r3(hit), proration: r3(pro), counted: r3(hit), inTop51: true });
  }
  rows.sort((a, b) => b.hit - a.hit);
  let activeCommit = 0, outside = 0, ir = 0, n = 0, cutoff51 = 0;
  for (const r of rows) {
    if (r.status === 'PS' || !r.inTop51) continue;
    n++;
    if (top51 && n > CAP_TABLES.top51) { r.inTop51 = false; r.counted = r.proration; outside += r.proration; continue; }
    if (top51 && n === CAP_TABLES.top51) cutoff51 = r.hit;
    activeCommit += r.hit;
    if (r.status !== 'A') ir += r.hit;
  }
  const cap = leagueCap(state, year);
  const rollover = team.capRollover?.[year] || 0;
  const adjustments = team.capAdjust?.[year] || 0;
  const limit = cap + rollover + adjustments;
  const deadMoney = (team.deadMoney?.[year] || 0) + voidCharges;
  const commitments = activeCommit + outside + practiceSquad + deadMoney;
  return {
    team: teamId, year, cap: r3(cap), rollover: r3(rollover), adjustments: r3(adjustments), limit: r3(limit), top51, rosterCount: n,
    activeCommit: r3(activeCommit), outside51Proration: r3(outside), injuredReserve: r3(ir), practiceSquad: r3(practiceSquad),
    voidCharges: r3(voidCharges), deadMoney: r3(deadMoney), commitments: r3(commitments), space: r3(limit - commitments), cutoff51: r3(cutoff51), cash: r3(cash), rows,
  };
}

/**
 * Cap space a club really has for a new contract with first-year cap hit `hit` in `year`: in the top-51 period a new
 * deal displaces the 51st contract, so only the difference costs space. Returns the space left after the signing.
 */
export function capRoomAfter(state: GameState, teamId: string, hit: number, year: number = capYear(state), summary?: TeamCapSummary): number {
  const s = summary || teamCapSummary(state, teamId, year);
  const net = s.top51 && s.rosterCount >= CAP_TABLES.top51 ? Math.max(0, hit - s.cutoff51) : hit;
  return r3(s.space - net);
}

/** True when the club is at or under its cap limit for the year (default: current league year). Does not mutate. */
export function isCapCompliant(state: GameState, teamId: string, year: number = capYear(state)): boolean {
  return teamCapSummary(state, teamId, year).space >= -0.0005;
}

/** Human-readable cap issues for a club (over the cap now, over next year, cash over the owner's budget, heavy dead money). Does not mutate. */
export function capProblems(state: GameState, teamId: string): string[] {
  const out: string[] = [];
  const cy = capYear(state);
  const team = state.teams[teamId];
  const now = teamCapSummary(state, teamId, cy);
  const m = (x: number) => `$${Math.abs(x).toFixed(2)}M`;
  if (now.space < -0.0005) out.push(`Over the ${cy} salary cap by ${m(now.space)}${now.top51 ? ' (top-51 accounting)' : ''}. Release, trade or restructure players to comply.`);
  else if (now.top51 && state.phase === 'CAMP') {
    const all = teamCapSummary(state, teamId, cy, { top51: false });
    if (all.space < 0) out.push(`Under the cap for now, but all contracts count from Week 1: the full roster is ${m(all.space)} over the ${cy} cap.`);
  }
  const next = teamCapSummary(state, teamId, cy + 1);
  if (next.space < -0.0005) out.push(`Projected ${m(next.space)} over the ${cy + 1} cap with ${next.rosterCount} players under contract.`);
  if (now.deadMoney > 0.15 * now.cap) out.push(`Dead money of ${m(now.deadMoney)} takes up ${(100 * now.deadMoney / now.cap).toFixed(0)}% of the ${cy} cap.`);
  const budget = team.finance?.cashBudget;
  if (budget && now.cash > budget + 0.0005) out.push(`Player cash of ${m(now.cash)} is ${m(now.cash - budget)} over the owner's ${m(budget)} budget.`);
  if (state.settings.fullCapRules && now.top51 && now.rosterCount < CAP_TABLES.top51) out.push(`Only ${now.rosterCount} players under contract; at least ${CAP_TABLES.top51} are needed.`);
  return out;
}

/**
 * Carry unused cap space of `endingYear` into the next year (counting every contract, not just the top 51).
 * Mutates team.capRollover[endingYear + 1]; returns the amount (0 when the club finished over the cap).
 */
export function computeRollover(state: GameState, teamId: string, endingYear: number): number {
  const team = state.teams[teamId];
  const s = teamCapSummary(state, teamId, endingYear, { top51: false });
  const amount = Math.max(0, s.space);
  if (!team.capRollover) team.capRollover = {};
  team.capRollover[endingYear + 1] = r3(amount);
  return r3(amount);
}

// ---------------------------------------------------------------------------------------------------------------
// Release
// ---------------------------------------------------------------------------------------------------------------

export interface ReleaseImpact {
  ok: boolean; reason?: string;
  team: string | null; year: number;
  capHitBefore: number;      // this year's cap charge while on the roster
  nextHitBefore: number;     // next year's cap charge while on the roster
  deadNow: number;           // dead money charged this year
  deadNext: number;          // dead money pushed to next year (post-June 1 only)
  savingsNow: number;        // capHitBefore - deadNow (negative = cutting him costs space)
  savingsNext: number;       // nextHitBefore - deadNext
  cashSaved: number;         // salary no longer owed over the rest of the deal
  postJune1: boolean;        // the split actually used
  usesDesignation: boolean;  // a post-June 1 designation would be consumed
  designationsLeft: number;  // before this move
  parts: { proration: number; futureProration: number; salaryNow: number; futureGuarantees: number };
}

function addDead(team: Team, year: number, amount: number) {
  if (!team.deadMoney) team.deadMoney = {};
  if (amount) team.deadMoney[year] = r3((team.deadMoney[year] || 0) + amount);
}

/** Post-June 1 designations a club has left this league year. */
export function june1DesignationsLeft(state: GameState, teamId: string): number {
  const t = state.teams[teamId] as TeamCapExt;
  return Math.max(0, CAP_TABLES.june1Designations - (t?.june1Used?.[capYear(state)] || 0));
}

/**
 * Cap effect of releasing a player today. Does not mutate.
 * Pre-June 1: all remaining bonus proration and guaranteed salary accelerates into this year.
 * Post-June 1 (automatic after June 1, or `postJune1: true` to use one of the club's two designations): only this year's
 * proration and salary obligations count now; future proration and guarantees hit next year.
 * In season the base salary already paid stays on the books. Guaranteed salary is never offset.
 * With fullCapRules off everything lands in the current year.
 */
export function releaseImpact(state: GameState, pid: string, opts: { postJune1?: boolean } = {}): ReleaseImpact {
  const p = state.players[pid];
  const year = capYear(state);
  const none: ReleaseImpact = { ok: false, team: p?.team ?? null, year, capHitBefore: 0, nextHitBefore: 0, deadNow: 0, deadNext: 0, savingsNow: 0, savingsNext: 0, cashSaved: 0, postJune1: false, usesDesignation: false, designationsLeft: 0, parts: { proration: 0, futureProration: 0, salaryNow: 0, futureGuarantees: 0 } };
  if (!p) return { ...none, reason: 'Unknown player.' };
  if (!p.team || !p.contract) return { ...none, reason: 'Player is not under contract.' };
  const full = state.settings.fullCapRules;
  const left = june1DesignationsLeft(state, p.team);
  const ys = schedule(p, year);
  const cur = ys.find(y => y.y === year);
  const future = ys.filter(y => y.y > year);
  const share = earnedShare(state, year);
  const inSeason = share > 0;
  const proNow = cur ? cur.pro + cur.option : 0;
  const proFuture = sumBy(future, y => y.pro + y.option);
  let salaryNow = 0, cashNow = 0;
  if (cur && !cur.void) {
    const paid = cur.base * share + (inSeason ? cur.roster + cur.workout : 0);
    salaryNow = Math.max(paid, Math.min(cur.gtd, cur.base + cur.roster + cur.workout));
    cashNow = cur.base + cur.roster + cur.workout - salaryNow;
    if (full && (p.contract as ContractExt).vsb) salaryNow -= Math.max(0, cur.base - minimumSalary(CAP_TABLES.vsbChargedAtExp, year)) * (salaryNow / Math.max(0.001, cur.base));
  }
  const gtdFuture = sumBy(future, y => (y.void ? 0 : y.gtd));
  const auto = full && afterJune1(state);
  const wantsDesignation = full && !auto && !!opts.postJune1 && future.length > 0;
  const usesDesignation = wantsDesignation && left > 0;
  const post = auto || usesDesignation;
  const capHitBefore = playerCapHit(p, year, !full), nextHitBefore = playerCapHit(p, year + 1, !full);
  const deadNow = r3(proNow + salaryNow + (post ? 0 : proFuture + gtdFuture));
  const deadNext = r3(post ? proFuture + gtdFuture : 0);
  return {
    ok: true, reason: wantsDesignation && !usesDesignation ? 'No post-June 1 designations left this year; treated as a standard release.' : undefined,
    team: p.team, year, capHitBefore, nextHitBefore, deadNow, deadNext,
    savingsNow: r3(capHitBefore - deadNow), savingsNext: r3(nextHitBefore - deadNext),
    cashSaved: r3(cashNow + sumBy(future, y => (y.void ? 0 : y.base + y.roster + y.workout - y.gtd))),
    postJune1: post, usesDesignation, designationsLeft: left,
    parts: { proration: r3(proNow), futureProration: r3(proFuture), salaryNow: r3(salaryNow), futureGuarantees: r3(gtdFuture) },
  };
}

/**
 * Apply the cap side of a release: adds dead money to the club (this year and, post-June 1, next year), consumes a
 * post-June 1 designation when one is used, and removes the player's contract and extension.
 * It does NOT change player.team/status or the depth chart: the roster module moves the player afterwards.
 */
export function applyRelease(state: GameState, pid: string, opts: { postJune1?: boolean } = {}): ReleaseImpact {
  const imp = releaseImpact(state, pid, opts);
  if (!imp.ok || !imp.team) return imp;
  const p = state.players[pid];
  const team = state.teams[imp.team] as TeamCapExt;
  addDead(team, imp.year, imp.deadNow);
  addDead(team, imp.year + 1, imp.deadNext);
  if (imp.usesDesignation) { if (!team.june1Used) team.june1Used = {}; team.june1Used[imp.year] = (team.june1Used[imp.year] || 0) + 1; }
  delete p.contract; delete p.extension;
  return imp;
}

/**
 * A contract has run out: any void-year proration accelerates into `newYear` as dead money for the club, the contract is
 * removed and an agreed extension (if any) becomes the current contract. Call at the league-year rollover for players
 * whose last real contract year is newYear - 1. Mutates team.deadMoney and the player. Returns the dead money added.
 */
export function applyContractExpiry(state: GameState, pid: string, newYear: number): number {
  const p = state.players[pid];
  if (!p?.contract || lastContractYear(p.contract) >= newYear) return 0;
  if (p.extension) {
    // extended before the void date: the old proration keeps its schedule, carried on the new contract
    for (const v of p.contract.years) {
      if (!(v.y >= newYear) || !(v.pro || v.option)) continue;
      const y = p.extension.years.find(o => o.y === v.y);
      if (y) { y.pro = r3(y.pro + v.pro); y.option = r3(y.option + v.option); }
      else p.extension.years.push({ y: v.y, base: 0, pro: v.pro, roster: 0, workout: 0, option: v.option, gtd: 0, void: true });
    }
    p.extension.years.sort((a, b) => a.y - b.y);
    p.contract = p.extension; delete p.extension;
    return 0;
  }
  const dead = r3(sumBy(p.contract.years, y => (y.void && y.y >= newYear ? y.pro + y.option : 0)));
  if (dead && p.team && state.teams[p.team]) addDead(state.teams[p.team], newYear, dead);
  delete p.contract;
  return dead;
}

// ---------------------------------------------------------------------------------------------------------------
// Trade
// ---------------------------------------------------------------------------------------------------------------

export interface TradeImpact {
  ok: boolean; reason?: string; year: number; from: string | null;
  paidDown: number;          // amount actually converted (clamped to what is left of this year's base above the minimum)
  capHitBefore: number;      // old club's charge this year before the trade
  deadNow: number; deadNext: number;   // old club
  savingsNow: number; savingsNext: number;
  acquiringHitNow: number;   // what the new club is charged this year (rest of the base, unpaid bonuses)
  acquiringHitNext: number;  // and next year (no old proration)
  postJune1: boolean;
}

/**
 * Cap effect of trading a player today. Does not mutate.
 * The old club keeps all remaining bonus proration (accelerated into this year, or split this year / next year after
 * June 1) plus the salary it has already paid in season. The new club takes over the remaining base salaries and
 * bonuses with no proration. `paidDown` converts that much of this year's remaining base into a bonus the old club pays
 * (and is charged) before the trade.
 */
export function tradeImpact(state: GameState, pid: string, opts: { paidDown?: number } = {}): TradeImpact {
  const p = state.players[pid];
  const year = capYear(state);
  const none: TradeImpact = { ok: false, year, from: p?.team ?? null, paidDown: 0, capHitBefore: 0, deadNow: 0, deadNext: 0, savingsNow: 0, savingsNext: 0, acquiringHitNow: 0, acquiringHitNext: 0, postJune1: false };
  if (!p) return { ...none, reason: 'Unknown player.' };
  if (!p.team || !p.contract) return { ...none, reason: 'Player is not under contract.' };
  const full = state.settings.fullCapRules;
  const ys = schedule(p, year);
  const cur = ys.find(y => y.y === year);
  const future = ys.filter(y => y.y > year);
  const share = earnedShare(state, year);
  const inSeason = share > 0;
  const proNow = cur ? cur.pro + cur.option : 0;
  const proFuture = sumBy(future, y => y.pro + y.option);
  let paid = 0, remBase = 0, remBonus = 0;
  if (cur && !cur.void) {
    paid = cur.base * share + (inSeason ? cur.roster + cur.workout : 0);
    remBase = cur.base * (1 - share);
    remBonus = inSeason ? 0 : cur.roster + cur.workout;
  }
  const floor = Math.min(remBase, minimumSalary(p.exp, year) * (1 - share));
  const paidDown = r3(Math.max(0, Math.min(opts.paidDown || 0, remBase - floor)));
  const post = full && afterJune1(state);
  const vsb = cur && !cur.void && full && (p.contract as ContractExt).vsb ? Math.max(0, cur.base - minimumSalary(CAP_TABLES.vsbChargedAtExp, year)) : 0;
  const deadNow = r3(proNow + paid - vsb * share + paidDown + (post ? 0 : proFuture));
  const deadNext = r3(post ? proFuture : 0);
  const capHitBefore = playerCapHit(p, year, !full), nextHitBefore = playerCapHit(p, year + 1, !full);
  const next = future.find(y => y.y === year + 1);
  return {
    ok: true, year, from: p.team, paidDown, capHitBefore, deadNow, deadNext,
    savingsNow: r3(capHitBefore - deadNow), savingsNext: r3(nextHitBefore - deadNext),
    acquiringHitNow: r3(remBase - vsb * (1 - share) - paidDown + remBonus + (cur && !cur.void && full ? cur.incentives || 0 : 0)),
    acquiringHitNext: r3(next && !next.void ? next.base + next.roster + next.workout + (full ? next.incentives || 0 : 0) : 0),
    postJune1: post,
  };
}

/**
 * Apply the cap side of a trade. Call BEFORE the trade module changes player.team (the dead money goes to the club he is
 * on now). Mutates: old club's deadMoney; the player's contract (and extension) lose all proration and void years, this
 * year's base becomes the unpaid remainder minus `paidDown`, already-paid bonuses are zeroed. Guarantees travel with the
 * contract. Does not move the player.
 */
export function applyTradeCap(state: GameState, pid: string, opts: { paidDown?: number } = {}): TradeImpact {
  const imp = tradeImpact(state, pid, opts);
  if (!imp.ok || !imp.from) return imp;
  const p = state.players[pid];
  const year = imp.year;
  addDead(state.teams[imp.from], year, imp.deadNow);
  addDead(state.teams[imp.from], year + 1, imp.deadNext);
  const share = earnedShare(state, year);
  for (const c of [p.contract, p.extension]) {
    if (!c) continue;
    c.years = c.years.filter(y => y.y >= year && !y.void);
    for (const y of c.years) {
      y.pro = 0; y.option = 0;
      if (y.y === year) {
        y.base = r3(Math.max(0, y.base * (1 - share) - imp.paidDown));
        if (share > 0) { y.roster = 0; y.workout = 0; }
        y.gtd = r3(Math.min(y.gtd, y.base + y.roster + y.workout));
      }
    }
  }
  if (p.contract && !p.contract.years.length) { if (p.extension) { p.contract = p.extension; delete p.extension; } }
  return imp;
}

// ---------------------------------------------------------------------------------------------------------------
// Restructure
// ---------------------------------------------------------------------------------------------------------------

export interface RestructureOption {
  voidYears: number;            // void years added
  prorationYears: number;       // years the converted bonus is spread over (max 5)
  maxConvert: number;           // most base salary that can be converted
  capSavedNow: number;          // at maxConvert
  addedPerYear: number;         // extra charge in each later proration year, at maxConvert
  addedByYear: Record<string, number>;
}
export interface RestructureOptions { ok: boolean; reason?: string; year: number; base: number; minBase: number; maxConvert: number; options: RestructureOption[] }

function restructureYears(p: Player, year: number, voidYearsToAdd: number): { existing: ContractYear[]; n: number; added: number } {
  const existing = schedule(p, year);
  const room = Math.max(0, CAP_TABLES.maxProration - existing.length);
  const added = Math.max(0, Math.min(Math.floor(voidYearsToAdd), room));
  return { existing, n: Math.min(CAP_TABLES.maxProration, existing.length + added), added };
}

/**
 * Restructure choices for a player: how much of this year's (unpaid) base can become a signing bonus - everything above
 * his minimum salary - and, for each number of added void years, how many years it prorates over (max 5), the cap saved
 * now and the charge added to later years. Not available for rookie deals in their first three years, tags, tenders or
 * practice squad contracts. Does not mutate.
 */
export function restructureOptions(state: GameState, pid: string): RestructureOptions {
  const p = state.players[pid];
  const year = capYear(state);
  const bad = (reason: string): RestructureOptions => ({ ok: false, reason, year, base: 0, minBase: 0, maxConvert: 0, options: [] });
  if (!p?.contract || !p.team) return bad('Player is not under contract.');
  const c = p.contract;
  if (c.tag) return bad('Tagged and tendered contracts cannot be restructured.');
  if (isPsDeal(p)) return bad('Practice squad contracts cannot be restructured.');
  if (isRookieDeal(p) && year < c.signed + 3) return bad('A rookie contract cannot be renegotiated until after its third season.');
  const cur = yearOf(c, year);
  if (!cur || cur.void) return bad('No salary this year to convert.');
  const share = earnedShare(state, year);
  const remBase = cur.base * (1 - share);
  const minBase = r3(minimumSalary(p.exp, year) * (1 - share));
  const maxConvert = r3(Math.max(0, remBase - minBase));
  if (maxConvert < 0.05) return bad('Base salary is already at (or near) the minimum.');
  const options: RestructureOption[] = [];
  for (let v = 0; v <= CAP_TABLES.maxProration - 1; v++) {
    const { existing, n, added } = restructureYears(p, year, v);
    if (added !== v) break;
    if (n < 2) continue;
    const per = r3(maxConvert / n);
    const addedByYear: Record<string, number> = {};
    for (let i = 1; i < n; i++) addedByYear[i < existing.length ? existing[i].y : existing[existing.length - 1].y + (i - existing.length + 1)] = per;
    options.push({ voidYears: v, prorationYears: n, maxConvert, capSavedNow: r3(maxConvert - per), addedPerYear: per, addedByYear });
  }
  if (!options.length) return bad('Nothing to spread the bonus over; add void years or extend the contract.');
  return { ok: true, year, base: r3(cur.base), minBase, maxConvert, options };
}

export interface RestructureResult { ok: boolean; reason?: string; converted: number; prorationYears: number; capSavedNow: number; addedByYear: Record<string, number> }

/**
 * Convert `amount` of this year's base salary into a signing bonus prorated over the remaining contract years plus
 * `voidYearsToAdd` new void years (max 5 years of proration in all). The amount is clamped to what is available above
 * the minimum salary. Mutates the player's contract (base, proration, guarantees, void years, `restructured`).
 * The player is paid the same cash, so no negotiation is needed.
 */
export function applyRestructure(state: GameState, pid: string, amount: number, voidYearsToAdd = 0): RestructureResult {
  const o = restructureOptions(state, pid);
  const fail = (reason?: string): RestructureResult => ({ ok: false, reason, converted: 0, prorationYears: 0, capSavedNow: 0, addedByYear: {} });
  if (!o.ok) return fail(o.reason);
  const p = state.players[pid];
  const year = o.year;
  const amt = r3(Math.max(0, Math.min(amount, o.maxConvert)));
  if (amt <= 0) return fail('Nothing to convert.');
  const { existing, n, added } = restructureYears(p, year, voidYearsToAdd);
  if (n < 2) return fail('Nothing to spread the bonus over; add void years.');
  const per = r3(amt / n);
  const last = (p.extension || p.contract!) as Contract;
  for (let i = 0; i < added; i++) {
    const vy: ContractYear = { y: existing[existing.length - 1].y + 1, base: 0, pro: 0, roster: 0, workout: 0, option: 0, gtd: 0, void: true };
    last.years.push(vy); existing.push(vy);
  }
  const cur = existing[0];
  const gtdBefore = cur.gtd;
  cur.base = r3(cur.base - amt);
  cur.gtd = r3(Math.max(0, Math.min(cur.gtd, cur.base + cur.roster + cur.workout)));
  const addedByYear: Record<string, number> = {};
  for (let i = 0; i < n; i++) { existing[i].pro = r3(existing[i].pro + per); if (i > 0) addedByYear[existing[i].y] = per; }
  const c = p.contract!;
  c.gtdTotal = r3(c.gtdTotal + amt - (gtdBefore - cur.gtd)); // the converted salary is now paid up front
  (c.restructured = c.restructured || []).push(year);
  return { ok: true, converted: amt, prorationYears: n, capSavedNow: r3(amt - per), addedByYear };
}

// ---------------------------------------------------------------------------------------------------------------
// Building contracts
// ---------------------------------------------------------------------------------------------------------------

function finish(c: Contract): Contract {
  const real = c.years.filter(y => !y.void);
  const bonus = sumBy(c.years, y => y.pro);
  c.total = r3(sumBy(real, y => y.base + y.roster + y.workout) + bonus);
  c.apy = r3(c.total / Math.max(1, real.length));
  c.gtdTotal = r3(bonus + sumBy(real, y => y.gtd));
  return c;
}

/**
 * Build a Contract from offer terms, starting in league year `startYear`, for a player with `exp` credited seasons.
 * The signing bonus is prorated evenly over years + voidYears, at most 5; the first `gtdYears` base salaries are fully
 * guaranteed; void years carry only proration. Incentives are treated as not likely to be earned (no cap charge).
 * A 4+ year veteran on a one-year deal at his minimum with at most the permitted extra pay gets the veteran salary
 * benefit (`vsb`: base charged at the 2-year minimum). Pure.
 */
export function contractFromOffer(terms: OfferTerms, startYear: number, exp: number): Contract {
  const years = Math.max(1, Math.floor(terms.years));
  const voids = Math.max(0, Math.min(Math.floor(terms.voidYears || 0), CAP_TABLES.maxProration - years));
  const n = Math.min(CAP_TABLES.maxProration, years + voids);
  const sb = Math.max(0, terms.signingBonus || 0);
  const per = r3(sb / n);
  const ys: ContractYear[] = [];
  for (let i = 0; i < years + voids; i++) {
    const real = i < years;
    const base = real ? Math.max(0, terms.salaries[i] ?? terms.salaries[terms.salaries.length - 1] ?? 0) : 0;
    const roster = real ? Math.max(0, terms.rosterBonus?.[i] || 0) : 0;
    ys.push({ y: startYear + i, base: r3(base), pro: i < n ? per : 0, roster: r3(roster), workout: 0, option: 0, gtd: real && i < (terms.gtdYears || 0) ? r3(base) : 0, void: !real });
  }
  const c: ContractExt = { signed: startYear, years: ys, apy: 0, total: 0, gtdTotal: 0, rookie: false, ntc: !!terms.ntc, source: 'sim' };
  if (terms.incentives) c.nltbe = terms.incentives;
  finish(c);
  if (qualifiesForVsb(terms, startYear, exp)) c.vsb = true;
  return c;
}

/** True when offer terms qualify for the veteran salary benefit (4+ seasons, one year, minimum base, limited extra pay). Pure. */
export function qualifiesForVsb(terms: OfferTerms, startYear: number, exp: number): boolean {
  if (exp < CAP_TABLES.vsbMinExp || Math.floor(terms.years) !== 1) return false;
  const min = minimumSalary(exp, startYear);
  const extra = (terms.signingBonus || 0) + (terms.rosterBonus?.[0] || 0);
  const maxBonus = CAP_TABLES.vsbMaxBonus * (minimumSalary(0, startYear) / minimumSalary(0, CAP_TABLES.baseYear));
  return Math.abs((terms.salaries[0] ?? 0) - min) < 0.0006 && extra <= maxBonus + 0.0006;
}

/** Round (1-7) of an overall pick, using typical round sizes with compensatory picks. Pure. */
export function roundOfPick(overallPick: number): number {
  const e = CAP_TABLES.roundEnds;
  for (let i = 0; i < e.length; i++) if (overallPick <= e[i]) return i + 1;
  return 7;
}

/** Four-year total of the rookie slot for an overall pick in a draft year (2026 scale grown with the cap). */
export function rookieSlotTotal(state: GameState, overallPick: number, year: number): number {
  const t = CAP_TABLES.rookieTotal;
  const pk = Math.max(1, Math.min(t[t.length - 1][0], overallPick));
  let v = t[t.length - 1][1];
  for (let i = 1; i < t.length; i++) {
    if (pk <= t[i][0]) { const [p0, v0] = t[i - 1], [p1, v1] = t[i]; v = Math.exp(Math.log(v0) + (Math.log(v1) - Math.log(v0)) * (pk - p0) / (p1 - p0)); break; }
  }
  return v * capGrowth(state, year);
}

/**
 * Slotted four-year rookie contract for an overall pick in draft year `year`.
 * Picks 1-100: year-one cap number = total / 5.5 and each later year rises by 25% of it (the CBA's 25% rule); the
 * signing bonus is four times (year-one cap number - rookie minimum). Later picks: minimum salaries plus a slotted bonus.
 * Round 1 (and round 2 through pick 48) is fully guaranteed; rest of round 2 three years; round 3 two years; rounds 4-7
 * bonus only. Round 1 carries `fifthYearOption: 'available'`. Pure apart from reading the cap table.
 */
export function rookieContract(state: GameState, overallPick: number, year: number, round: number = roundOfPick(overallPick)): Contract {
  const total = rookieSlotTotal(state, overallPick, year);
  const mins = [0, 1, 2, 3].map(i => minimumSalary(i, year + i));
  const ys: ContractYear[] = [];
  let sb: number;
  if (overallPick <= CAP_TABLES.rookie25RuleThrough) {
    const y1 = total / 5.5;
    sb = Math.max(0, 4 * (y1 - mins[0]));
    for (let i = 0; i < 4; i++) ys.push({ y: year + i, base: r3(Math.max(mins[i], y1 * (1 + 0.25 * i) - sb / 4)), pro: r3(sb / 4), roster: 0, workout: 0, option: 0, gtd: 0, void: false });
  } else {
    sb = Math.max(0.05 * capGrowth(state, year), total - sumBy(mins, m => m));
    for (let i = 0; i < 4; i++) ys.push({ y: year + i, base: mins[i], pro: r3(sb / 4), roster: 0, workout: 0, option: 0, gtd: 0, void: false });
  }
  const gtdYears = round === 1 || overallPick <= CAP_TABLES.rookieFullGtdThrough ? 4 : round === 2 ? 3 : round === 3 ? 2 : 0;
  for (let i = 0; i < gtdYears; i++) ys[i].gtd = ys[i].base;
  const c: Contract = { signed: year, years: ys, apy: 0, total: 0, gtdTotal: 0, rookie: true, ntc: false, source: 'sim' };
  if (round === 1) c.fifthYearOption = 'available';
  return finish(c);
}

/** Three-year undrafted free agent contract at the minimum salaries with a small signing bonus (default CAP_TABLES.udfaBonus). Pure. */
export function udfaContract(state: GameState, year: number, signingBonus: number = CAP_TABLES.udfaBonus): Contract {
  const ys: ContractYear[] = [0, 1, 2].map(i => ({ y: year + i, base: minimumSalary(i, year + i), pro: r3(signingBonus / 3), roster: 0, workout: 0, option: 0, gtd: 0, void: false }));
  return finish({ signed: year, years: ys, apy: 0, total: 0, gtdTotal: 0, rookie: true, ntc: false, source: 'sim' });
}

/** One-year practice squad contract (source 'ps'); `weeksLeft` prorates it for an in-season signing. Pure. */
export function practiceSquadContract(state: GameState, exp: number, year: number, weeksLeft: number = CAP_TABLES.psWeeks): Contract {
  const sal = Math.round(practiceSquadSalary(exp, year) * Math.max(0, Math.min(1, weeksLeft / CAP_TABLES.psWeeks)) * 1e4) / 1e4;
  return { signed: year, years: [{ y: year, base: sal, pro: 0, roster: 0, workout: 0, option: 0, gtd: 0, void: false }], apy: sal, total: sal, gtdTotal: 0, rookie: false, ntc: false, source: 'ps' };
}

/** One-year minimum-salary contract; 4+ year veterans get the veteran salary benefit flag. Pure. */
export function minimumContract(exp: number, year: number): Contract {
  const base = minimumSalary(exp, year);
  return contractFromOffer({ years: 1, salaries: [base], signingBonus: 0, rosterBonus: [0], gtdYears: 0, voidYears: 0, incentives: 0, ntc: false }, year, exp);
}

// ---------------------------------------------------------------------------------------------------------------
// Free-agent classes, tags, tenders, fifth-year option
// ---------------------------------------------------------------------------------------------------------------

/**
 * Accrued seasons the player will have when his contract runs out. Assumes player.exp counts seasons completed before
 * state.season and is incremented when state.season advances.
 */
export function accruedAtExpiry(state: GameState, p: Player): number {
  const last = p.contract ? lastContractYear(p.contract) : state.season - 1;
  return p.exp + Math.max(0, last + 1 - state.season);
}

/**
 * Free-agent class of a player when his contract expires: 'ERFA' with fewer than 3 accrued seasons, 'RFA' with exactly 3,
 * 'UFA' with 4 or more. Players without a contract are classed on their current seasons. Does not mutate.
 */
export function playerFreeAgentType(state: GameState, pid: string): 'UFA' | 'RFA' | 'ERFA' {
  const p = state.players[pid];
  if (!p) return 'UFA';
  const acc = accruedAtExpiry(state, p);
  return acc >= 4 ? 'UFA' : acc === 3 ? 'RFA' : 'ERFA';
}

export interface ExpiringContract { pid: string; name: string; pos: Pos; age: number; ovr: number; capHit: number; faType: 'UFA' | 'RFA' | 'ERFA'; voidDead: number; fifthYearOption: boolean }

/**
 * Players of a club whose contract ends after league year `year` (default: current) and who have no extension, with
 * their free-agent class, the void-year dead money their expiry triggers and whether a fifth-year option is available.
 * Practice squad players are left out. Largest cap hit first. Does not mutate.
 */
export function expiringContracts(state: GameState, teamId: string, year: number = capYear(state)): ExpiringContract[] {
  const out: ExpiringContract[] = [];
  for (const pid in state.players) {
    const p = state.players[pid];
    if (p.team !== teamId || !p.contract || p.extension || isPsDeal(p) || lastContractYear(p.contract) !== year) continue;
    out.push({
      pid, name: p.name, pos: p.pos, age: p.age, ovr: p.ovr, capHit: playerCapHit(p, year), faType: playerFreeAgentType(state, pid),
      voidDead: r3(sumBy(p.contract.years, y => (y.void ? y.pro + y.option : 0))), fifthYearOption: fifthYearOptionValue(state, pid).eligible,
    });
  }
  return out.sort((a, b) => b.capHit - a.capHit);
}

/** Prior-year salary used by the 120% rule: the player's cap number in the year before `year`. */
function priorSalary(state: GameState, pid: string | undefined, year: number): number {
  const p = pid ? state.players[pid] : undefined;
  return p?.contract ? capHit(p.contract, year - 1, { scheduled: true }) : 0;
}

/**
 * Non-exclusive franchise tag for a position in a league year: the 2026 table grown with the cap, or 120% of the
 * player's prior-year salary when `pid` is given and that is higher (this also covers a second straight tag).
 */
export function franchiseTagValue(state: GameState, pos: Pos, year: number, pid?: string): number {
  const table = CAP_TABLES.franchise[TAG_GROUP[pos]] * capGrowth(state, year);
  return r3(Math.max(table, CAP_TABLES.tagPriorSalaryMult * priorSalary(state, pid, year)));
}

/** Transition tag for a position in a league year (top-10 average; same 120% floor as the franchise tag). */
export function transitionTagValue(state: GameState, pos: Pos, year: number, pid?: string): number {
  const table = CAP_TABLES.transition[TAG_GROUP[pos]] * capGrowth(state, year);
  return r3(Math.max(table, CAP_TABLES.tagPriorSalaryMult * priorSalary(state, pid, year)));
}

export interface RfaTenders { first: number; second: number; original: number; rofr: number }
/**
 * Restricted free agent tender amounts for a league year (first-round, second-round, original-round and right of first
 * refusal only). With `pid`, each is at least 110% of his prior-year base salary.
 */
export function rfaTenderValues(state: GameState, year: number, pid?: string): RfaTenders {
  const g = capGrowth(state, year);
  const p = pid ? state.players[pid] : undefined;
  const prior = (p?.contract && yearOf(p.contract, year - 1)?.base || 0) * CAP_TABLES.rfaPriorSalaryMult;
  const f = (x: number) => r3(Math.max(x * g, prior));
  return { first: f(CAP_TABLES.rfa.first), second: f(CAP_TABLES.rfa.second), original: f(CAP_TABLES.rfa.original), rofr: f(CAP_TABLES.rfa.rofr) };
}

/** Exclusive-rights free agent tender: the minimum salary for the seasons he will have in `year`. */
export function erfaTenderValue(state: GameState, pid: string, year: number): number {
  const p = state.players[pid];
  return minimumSalary(p ? accruedAtExpiry(state, p) : 0, year);
}

export type TagKind = 'franchise' | 'transition' | 'rfa-first' | 'rfa-second' | 'rfa-original' | 'rfa-rofr' | 'erfa';
export interface TagResult { ok: boolean; reason?: string; kind: TagKind; year: number; value: number; contract?: Contract }

/**
 * Tag or tender a player whose contract is expiring. Creates a one-year contract for the next league year (fully
 * guaranteed for franchise/transition tags, not guaranteed for tenders) and stores it as player.extension while his
 * current deal is still running, otherwise as player.contract. Franchise/transition tags are limited to one per club per
 * year and recorded in team.tagsUsed[year]. RFA tenders need an RFA, the ERFA tender an ERFA. Mutates player and team.
 */
export function applyTag(state: GameState, pid: string, kind: TagKind): TagResult {
  const p = state.players[pid];
  const cy = capYear(state);
  const fail = (reason: string): TagResult => ({ ok: false, reason, kind, year: cy, value: 0 });
  if (!p || !p.team) return fail('Player is not on a club.');
  if (p.extension) return fail('Player already has a contract for next year.');
  const team = state.teams[p.team];
  const running = !!p.contract && lastContractYear(p.contract) >= cy;
  const year = p.contract ? Math.max(cy, lastContractYear(p.contract) + 1) : cy;
  if (running && lastContractYear(p.contract!) > cy) return fail('Contract is not expiring.');
  const fa = playerFreeAgentType(state, pid);
  const acc = accruedAtExpiry(state, p);
  let value = 0, gtd = 0;
  const c: ContractExt = { signed: year, years: [], apy: 0, total: 0, gtdTotal: 0, rookie: false, ntc: false, source: 'sim' };
  if (kind === 'franchise' || kind === 'transition') {
    if (fa === 'ERFA') return fail('Exclusive-rights players are tendered, not tagged.');
    if (team.tagsUsed?.[year] && team.tagsUsed[year] !== pid) return fail(`The club has already used its ${year} tag.`);
    value = kind === 'franchise' ? franchiseTagValue(state, p.pos, year, pid) : transitionTagValue(state, p.pos, year, pid);
    gtd = value; c.tag = kind;
    if (!team.tagsUsed) team.tagsUsed = {};
    team.tagsUsed[year] = pid;
  } else if (kind === 'erfa') {
    if (fa !== 'ERFA') return fail('Only players with fewer than three accrued seasons can get the exclusive-rights tender.');
    value = minimumSalary(acc, year); c.tag = 'erfa';
  } else {
    if (fa !== 'RFA') return fail('Only players with exactly three accrued seasons are restricted free agents.');
    const level = kind.slice(4) as 'first' | 'second' | 'original' | 'rofr';
    value = rfaTenderValues(state, year, pid)[level]; c.tag = 'rfa'; c.tender = level;
  }
  c.years = [{ y: year, base: value, pro: 0, roster: 0, workout: 0, option: 0, gtd, void: false }];
  finish(c);
  if (running) p.extension = c; else p.contract = c;
  return { ok: true, kind, year, value, contract: c };
}

export type FifthYearTier = 'basic' | 'playtime' | 'probowl1' | 'probowl2';
export interface FifthYearOption { eligible: boolean; reason?: string; tier: FifthYearTier; value: number; year: number; proBowls: number }

/** Pro Bowl selections of a player in the given seasons, read from state.awards (any award whose name contains "Pro Bowl"). */
function proBowls(state: GameState, pid: string, seasons: number[]): number {
  let n = 0;
  for (const a of state.awards || []) if (a.pid === pid && seasons.includes(a.season) && /pro bowl/i.test(a.name)) n++;
  return n;
}

/**
 * Fifth-year option salary for a first-round pick, by the CBA's four tiers over his first three seasons:
 * two or more Pro Bowls = franchise tag, one = transition tag (both of the decision year, his fourth season),
 * playing time (75% of snaps in two of three seasons, or 75% on average, or 50% in each) = average of the 3rd-20th
 * salaries, otherwise basic = 3rd-25th. Pro Bowls come from state.awards and snap shares from player.stats[season].snaps
 * (snaps / 1080); with no snap data he falls back to basic. `eligible` is true only for a round-1 rookie deal whose
 * option is still open in or after his fourth league year. Does not mutate.
 */
export function fifthYearOptionValue(state: GameState, pid: string): FifthYearOption {
  const p = state.players[pid];
  const cy = capYear(state);
  const out: FifthYearOption = { eligible: false, tier: 'basic', value: 0, year: cy + 1, proBowls: 0 };
  if (!p?.contract || !p.draft) return { ...out, reason: 'Not on a drafted rookie contract.' };
  const dy = p.draft.year, decision = dy + 3;
  out.year = dy + 4;
  const g = TAG_GROUP[p.pos];
  const seasons = [dy, dy + 1, dy + 2];
  out.proBowls = proBowls(state, pid, seasons);
  const shares = seasons.map(s => (p.stats?.[s]?.snaps ?? -1) / CAP_TABLES.fullSeasonSnaps);
  const known = shares.every(s => s >= 0);
  const playtime = known && (shares.filter(s => s >= 0.75).length >= 2 || (shares[0] + shares[1] + shares[2]) / 3 >= 0.75 || shares.every(s => s >= 0.5));
  const growth = capGrowth(state, decision);
  if (out.proBowls >= 2) { out.tier = 'probowl2'; out.value = r3(CAP_TABLES.franchise[g] * growth); }
  else if (out.proBowls === 1) { out.tier = 'probowl1'; out.value = r3(CAP_TABLES.transition[g] * growth); }
  else if (playtime) { out.tier = 'playtime'; out.value = r3(CAP_TABLES.fifthYear.playtime[g] * growth); }
  else { out.tier = 'basic'; out.value = r3(CAP_TABLES.fifthYear.basic[g] * growth); }
  if (p.draft.round !== 1 || !isRookieDeal(p)) return { ...out, reason: 'Only first-round picks on their rookie contract have a fifth-year option.' };
  if (p.contract.fifthYearOption === 'exercised' || p.contract.fifthYearOption === 'declined') return { ...out, reason: `Option already ${p.contract.fifthYearOption}.` };
  if (lastContractYear(p.contract) !== dy + 3) return { ...out, reason: 'Contract no longer has its original length.' };
  if (cy < decision) return { ...out, reason: `The option can be exercised after his third season (${decision}).` };
  if (cy > decision || state.date > `${decision}-05-03`) return { ...out, reason: 'The option deadline (early May of his fourth year) has passed.' };
  out.eligible = true;
  return out;
}

/**
 * Exercise the fifth-year option: adds a fully guaranteed fifth year at the option salary and marks the contract.
 * `force` skips the deadline/eligibility window (the value is still computed). Mutates the player's contract.
 */
export function exerciseFifthYearOption(state: GameState, pid: string, force = false): FifthYearOption {
  const o = fifthYearOptionValue(state, pid);
  const p = state.players[pid];
  if (!p?.contract || (!o.eligible && !(force && o.value > 0 && p.draft?.round === 1 && p.contract.fifthYearOption !== 'exercised'))) return o;
  p.contract.years = p.contract.years.filter(y => !(y.y === o.year && !y.pro && !y.option));
  p.contract.years.push({ y: o.year, base: o.value, pro: 0, roster: 0, workout: 0, option: 0, gtd: o.value, void: false });
  p.contract.years.sort((a, b) => a.y - b.y);
  p.contract.fifthYearOption = 'exercised';
  p.contract.total = r3(p.contract.total + o.value);
  p.contract.gtdTotal = r3(p.contract.gtdTotal + o.value);
  return { ...o, eligible: true, reason: undefined };
}

/** Decline the fifth-year option (marks the contract). Mutates. */
export function declineFifthYearOption(state: GameState, pid: string): void {
  const c = state.players[pid]?.contract;
  if (c && c.fifthYearOption !== 'exercised') c.fifthYearOption = 'declined';
}

// ---------------------------------------------------------------------------------------------------------------
// Compensatory picks
// ---------------------------------------------------------------------------------------------------------------

/**
 * Record a free-agent signing in state.transactions with the payload compensatoryPicks() reads. Call it when a player
 * signs with a club as a free agent; `from` is the club he finished last season with (null if none) and `faType` 'SFA'
 * if he had been released. Mutates state.transactions.
 */
export function recordFaSign(state: GameState, payload: FaSignPayload, text?: string): FaSignTransaction {
  const p = state.players[payload.pid];
  const t: FaSignTransaction = {
    date: state.date, team: payload.to, kind: 'fa-sign', pids: [payload.pid], payload,
    text: text || `${p?.name || payload.pid} signs with ${state.teams[payload.to]?.name || payload.to} (${payload.years} yr, $${payload.total.toFixed(1)}M)`,
  };
  state.transactions.push(t);
  return t;
}

export interface CompPickAward { team: string; round: number; pid: string; apy: number; pick: DraftPick }

/** Compensatory round (3-7) a free-agent contract is worth, or 0 if it does not qualify. */
export function compRound(state: GameState, apy: number, year: number): number {
  const share = apy / leagueCap(state, year);
  const cut = CAP_TABLES.comp.roundShare;
  for (let i = 0; i < cut.length; i++) if (share >= cut[i]) return i + 3;
  return 0;
}

/**
 * Compensatory picks for the `year` draft, from the previous year's free agency (simplified formula).
 * Qualifying moves are 'fa-sign' transactions of league year `year - 1`, dated on or before May 1, of an unrestricted
 * free agent who changed clubs, with an APY of at least 0.75% of the cap. Each is valued by APY (snaps played in that
 * season break ties) and given a round by APY share of the cap. For every club, each player signed cancels a player lost
 * (the best lost player of equal or lower value, else the lowest-valued one above); what is left over earns a pick in its
 * round. Max 4 per club, 32 league-wide, best first. Returns the awards (with ready-made DraftPick records, comp: true);
 * does not mutate state - the draft module adds them to state.picks.
 */
export function compensatoryPicks(state: GameState, year: number): CompPickAward[] {
  const faYear = year - 1;
  const cutoff = `${faYear}-${CAP_TABLES.comp.cutoff}`;
  interface Cfa { pid: string; from: string; to: string; apy: number; round: number; snaps: number }
  const seen: Record<string, Cfa> = {};
  for (const t of state.transactions as (Transaction & { payload?: FaSignPayload })[]) {
    const x = t.payload;
    if (t.kind !== 'fa-sign' || !x || x.leagueYear !== faYear || x.faType !== 'UFA' || !x.from || x.from === x.to || t.date > cutoff) continue;
    const round = compRound(state, x.apy, faYear);
    if (!round) continue;
    seen[x.pid] = { pid: x.pid, from: x.from, to: x.to, apy: x.apy, round, snaps: state.players[x.pid]?.stats?.[faYear]?.snaps || 0 };
  }
  const value = (a: Cfa, b: Cfa) => b.apy - a.apy || b.snaps - a.snaps || (a.pid < b.pid ? -1 : 1);
  const all = Object.keys(seen).map(k => seen[k]);
  const awards: (Cfa & { team: string })[] = [];
  for (const teamId in state.teams) {
    const lost = all.filter(c => c.from === teamId).sort(value);
    const gained = all.filter(c => c.to === teamId).sort(value);
    for (const g of gained) {
      if (!lost.length) break;
      let i = lost.findIndex(l => value(g, l) <= 0 && l !== g);   // best lost player worth no more than the one signed
      if (i < 0) i = lost.length - 1;                              // otherwise the cheapest one above him
      lost.splice(i, 1);
    }
    for (const l of lost.slice(0, CAP_TABLES.comp.maxPerTeam)) awards.push({ ...l, team: teamId });
  }
  awards.sort(value);
  return awards.slice(0, CAP_TABLES.comp.maxLeague)
    .sort((a, b) => a.round - b.round || value(a, b))
    .map(a => ({ team: a.team, round: a.round, pid: a.pid, apy: a.apy, pick: { season: year, round: a.round, orig: a.team, owner: a.team, comp: true } }));
}
