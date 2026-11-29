// Asset valuation on one common scale: draft-chart points (state.draftValues, pick 1 = 3000).
// Players are valued by surplus (what they produce minus what they cost), picks by projected slot.
import type { GameState, Player, Pos, Team, DraftPick, TradeAsset, PickCondition, ContractYear } from './types';
import { ALL_POS } from './types';
import { POS_VALUE, schemeOvr, calcOvr, ovrWeights, setOvrWeights } from './ratings';
import { clamp, leagueYear } from './util';
import { hash01 } from './rng';

// ---------------------------------------------------------------------------------------------
// Local cap helpers. cap.ts is written in parallel; swap these three for its versions later.
// ---------------------------------------------------------------------------------------------
/** Contract year of a player for a league year (undefined when not under contract that year). */
export function contractYear(p: Player, year: number): ContractYear | undefined {
  return p.contract?.years.find(y => y.y === year) ?? p.extension?.years.find(y => y.y === year);
}
/** Current-year cap hit of a player ($M): base + proration + roster + workout + option proration. */
export function capHit(state: GameState, pid: string, year = leagueYear(state.date)): number {
  const p = state.players[pid]; if (!p) return 0;
  const cy = contractYear(p, year); if (!cy) return 0;
  return cy.base + cy.pro + cy.roster + cy.workout + cy.option;
}
/** Team cap space for a league year ($M): cap + rollover − cap hits of players on the team (A/IR/PS) − dead money. Pure. */
export function teamCapSpace(state: GameState, teamId: string, year = leagueYear(state.date)): number {
  const team = state.teams[teamId]; if (!team) return 0;
  let used = 0;
  for (const p of teamPlayers(state, teamId)) if (p.status === 'A' || p.status === 'IR' || p.status === 'PS') used += capHit(state, p.id, year);
  return (state.capByYear[year] ?? state.meta.cap[year] ?? 0) + (team.capRollover?.[year] || 0) - used - (team.deadMoney?.[year] || 0);
}
/** Cap charge a team takes on this league year when it trades for the player: the unpaid part of base plus roster/workout bonuses (proration stays with the old club). */
export function acquiredCapCost(state: GameState, pid: string): number {
  const p = state.players[pid]; if (!p) return 0;
  const cy = contractYear(p, leagueYear(state.date)); if (!cy || cy.void) return 0;
  return (cy.base + cy.roster + cy.workout) * seasonFraction(state);
}
// ---------------------------------------------------------------------------------------------

/** Points per $1M of surplus value in the given cap year (pick 1 = 3000 points is about $50M of surplus). */
const PTS_PER_M = 60;
const PRIME_END: Record<Pos, number> = { QB: 34, RB: 27, FB: 29, WR: 29, TE: 30, OT: 31, OG: 31, C: 31, EDGE: 29, DT: 30, LB: 29, CB: 28, S: 29, K: 36, P: 36, LS: 36 };
/** Starters counted per position when judging rosters and needs. */
export const STARTERS: Record<Pos, number> = { QB: 1, RB: 1, FB: 0, WR: 3, TE: 1, OT: 2, OG: 2, C: 1, EDGE: 2, DT: 2, LB: 2, CB: 3, S: 2, K: 1, P: 1, LS: 1 };

const interp = (x: number, pts: [number, number][]): number => {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
  return pts[pts.length - 1][1];
};
const CAP_SHARE: [number, number][] = [[55, 0.002], [60, 0.003], [65, 0.005], [70, 0.008], [75, 0.018], [80, 0.045], [85, 0.1], [90, 0.155], [95, 0.19], [99, 0.21]];
const TALENT_PTS: [number, number][] = [[60, 0], [65, 30], [70, 90], [75, 200], [80, 420], [85, 800], [90, 1200], [95, 1600], [99, 1900]];

function ensureWeights(state: GameState) { if (!Object.keys(ovrWeights('QB')).length && state.meta?.ovrWeights) setOvrWeights(state.meta); }

/** Open-market salary per year ($M) for a player of this position and overall in a league year. QB at 97 is about 20% of the cap. */
export function marketApy(state: GameState, pos: Pos, ovr: number, year = leagueYear(state.date)): number {
  const cap = state.capByYear[year] ?? state.meta.cap[year] ?? 300;
  const min = state.meta.minSalary?.['0'] ?? 0.885;
  return Math.max(min, cap * POS_VALUE[pos] * interp(ovr, CAP_SHARE));
}

/** Share of the current league year's salary/production still ahead (1 in the offseason, falls through the regular season). */
export function seasonFraction(state: GameState): number {
  if (leagueYear(state.date) !== state.season) return 1;
  if (state.phase === 'REGULAR') return clamp((19 - (state.week || 1)) / 18, 0.1, 1);
  if (state.phase === 'PLAYOFFS' || state.phase === 'POSTSEASON' || state.phase === 'TAGS') return 0.05;
  return 1;
}

/** Players currently on a team (any roster status). Cached per state snapshot. */
export function teamPlayers(state: GameState, teamId: string): Player[] { return league(state).byTeam[teamId] || []; }

// ---- league snapshot cache (not stored in state) ----
interface LeagueSnap { key: string; byTeam: Record<string, Player[]>; posAvg: Record<string, number>; power: Record<string, number>; winProj: Record<string, number>; rank: Record<string, number> }
const SNAP = new WeakMap<GameState, LeagueSnap>();
function snapKey(s: GameState) { return `${s.date}|${s.week}|${s.tradeLog.length}|${s.transactions.length}|${s.uid}|${s.draft ? s.draft.current : -1}`; }
/** Drop cached league data (call after changing rosters by hand outside the engine's logged actions). */
export function invalidateValueCache(state: GameState) { SNAP.delete(state); }

const available = (p: Player) => (p.status === 'A' || p.status === 'IR' || p.status === 'PUP' || p.status === 'SUSP');
function topAt(players: Player[], pos: Pos, n: number, team?: Team): number[] {
  return players.filter(p => p.pos === pos && available(p) && !(p.inj?.seasonEnding)).map(p => (team ? schemeOvr(p, team) : p.ovr)).sort((a, b) => b - a).slice(0, n);
}
function league(state: GameState): LeagueSnap {
  const key = snapKey(state);
  let s = SNAP.get(state);
  if (s && s.key === key) return s;
  ensureWeights(state);
  const byTeam: Record<string, Player[]> = {};
  for (const id in state.teams) byTeam[id] = [];
  for (const id in state.players) { const p = state.players[id]; if (p.team && byTeam[p.team] && p.status !== 'FA' && p.status !== 'RET' && p.status !== 'DRAFT') byTeam[p.team].push(p); }
  const posSum: Record<string, number> = {}, posN: Record<string, number> = {}, power: Record<string, number> = {};
  for (const id in state.teams) {
    let num = 0, den = 0;
    for (const pos of ALL_POS) {
      const n = STARTERS[pos]; if (!n) continue;
      const top = topAt(byTeam[id], pos, n, state.teams[id]);
      while (top.length < n) top.push(45);
      for (const o of top) { posSum[pos] = (posSum[pos] || 0) + o; posN[pos] = (posN[pos] || 0) + 1; const w = pos === 'QB' ? 4 : POS_VALUE[pos]; num += o * w; den += w; }
    }
    power[id] = num / den;
  }
  const posAvg: Record<string, number> = {};
  for (const pos of ALL_POS) posAvg[pos] = posN[pos] ? posSum[pos] / posN[pos] : 70;
  const ids = Object.keys(state.teams);
  const avgPower = ids.reduce((a, id) => a + power[id], 0) / Math.max(1, ids.length);
  const winProj: Record<string, number> = {};
  for (const id of ids) {
    const r = state.teams[id].record; const gp = r ? r.w + r.l + r.t : 0;
    const prior = clamp(0.5 + (power[id] - avgPower) * 0.05, 0.15, 0.85);
    const pct = gp ? (r.w + r.t / 2) / gp : 0.5;
    winProj[id] = (pct * gp + prior * 7) / (gp + 7);
  }
  const sorted = ids.slice().sort((a, b) => winProj[a] - winProj[b] || (a < b ? -1 : 1));
  const rank: Record<string, number> = {};
  sorted.forEach((id, i) => { rank[id] = i + 1; });   // 1 = worst team = first pick
  s = { key, byTeam, posAvg, power, winProj, rank };
  SNAP.set(state, s);
  return s;
}
/** Projected win share (0-1) of a team from its record so far and roster strength. Pure. */
export function projectedWinPct(state: GameState, teamId: string): number { return league(state).winProj[teamId] ?? 0.5; }

// ---------------------------------------------------------------------------------------------
// Needs and strategy
// ---------------------------------------------------------------------------------------------
/** Recomputes and writes team.needs (0-100 per position; 50 = league-average starters and normal depth). Returns it. */
export function teamNeeds(state: GameState, teamId: string): Partial<Record<Pos, number>> {
  const team = state.teams[teamId]; const L = league(state); const roster = L.byTeam[teamId] || [];
  const needs: Partial<Record<Pos, number>> = {};
  for (const pos of ALL_POS) {
    const n = STARTERS[pos];
    const at = roster.filter(p => p.pos === pos && available(p) && !(p.inj?.seasonEnding));
    if (!n) { needs[pos] = at.length ? 10 : 25; continue; }
    const sorted = at.slice().sort((a, b) => schemeOvr(b, team) - schemeOvr(a, team));
    const top = sorted.slice(0, n);
    let avg = 0; for (let i = 0; i < n; i++) avg += top[i] ? schemeOvr(top[i], team) : 45; avg /= n;
    let need = 50 + (L.posAvg[pos] - avg) * (pos === 'QB' ? 5 : 4);
    for (const p of top) if (p.age > PRIME_END[pos] + 1) need += 6;
    const wantDepth = n + (n >= 2 ? 2 : 1);
    if (sorted.length < wantDepth) need += 8 * (wantDepth - sorted.length);
    else if (n >= 2 && sorted[n] && schemeOvr(sorted[n], team) < L.posAvg[pos] - 12) need += 5;
    needs[pos] = Math.round(clamp(need, 0, 100));
  }
  team.needs = needs;
  return needs;
}
/** Sets and returns team.strategy from projected strength and the age of its core. */
export function teamStrategy(state: GameState, teamId: string): 'contend' | 'neutral' | 'rebuild' {
  const team = state.teams[teamId]; const L = league(state);
  const p = L.winProj[teamId] ?? 0.5;
  const core = (L.byTeam[teamId] || []).filter(available).sort((a, b) => b.ovr - a.ovr).slice(0, 22);
  const age = core.length ? core.reduce((a, x) => a + x.age, 0) / core.length : 27;
  const gp = team.record ? team.record.w + team.record.l + team.record.t : 0;
  const hi = gp >= 6 ? 0.58 : 0.59, lo = gp >= 6 ? 0.4 : 0.4;
  let s: 'contend' | 'neutral' | 'rebuild' = p >= hi ? 'contend' : p <= lo ? 'rebuild' : 'neutral';
  if (s === 'neutral' && age >= 28.3 && p >= 0.5) s = 'contend';
  if (s === 'neutral' && age <= 26 && p < 0.47) s = 'rebuild';
  team.strategy = s;
  return s;
}
function needOf(state: GameState, team: Team, pos: Pos): number { if (!team.needs) teamNeeds(state, team.id); return team.needs![pos] ?? 50; }
function strategyOf(state: GameState, team: Team) { return team.strategy ?? teamStrategy(state, team.id); }
/** How much an AI club leans toward picks/youth (+) or veterans (−): about ±0.2. Zero for the user's club. */
function pickBias(state: GameState, team: Team | undefined): number {
  if (!team || team.id === state.userTeam) return 0;
  return (state.settings?.aiFavor ?? 0) / 100 * 0.15 + ((team.gm?.favorPicks ?? 50) - 50) / 50 * 0.08;
}

// ---------------------------------------------------------------------------------------------
// Player value
// ---------------------------------------------------------------------------------------------
/** Projected overall for the next `years` seasons (index 0 = now) from age, position and potential. */
export function projectOvr(pos: Pos, age: number, ovr: number, pot: number, years = 5): number[] {
  const out = [ovr]; let cur = ovr; const cap = Math.min(pot, ovr + 8);
  for (let t = 1; t < years; t++) {
    const a = age + t - 1;   // age during the season that just ended
    if (a < 26 && cap > cur) cur += (cap - cur) * (a < 22 ? 0.3 : a < 23 ? 0.26 : a < 24 ? 0.2 : a < 25 ? 0.15 : 0.1);
    const past = age + t - PRIME_END[pos];
    if (past > 0) cur -= pos === 'RB' ? (past <= 2 ? 2.5 : 4) : (past <= 2 ? 1.5 : 3);
    out.push(cur);
  }
  return out;
}

export interface ValueOpts { ovr?: number; pot?: number; /** value as an asset the team already owns and would give up */ own?: boolean }

/**
 * Trade value of a player in draft-chart points (can be negative for bad contracts). Pure apart from filling
 * team.needs/strategy when they are missing.
 * Surplus value: projected market worth of his play over the years of control minus what an acquiring club pays him,
 * plus a talent premium by rating and position, adjusted for age, potential, injury and, when `forTeam` is given,
 * scheme fit, that club's need at the position, its strategy and its GM's lean toward picks or veterans.
 */
export function playerValue(state: GameState, pid: string, forTeam?: string, opts: ValueOpts = {}): number {
  const p = state.players[pid]; if (!p || p.status === 'RET') return 0;
  ensureWeights(state);
  const team = forTeam ? state.teams[forTeam] : undefined;
  const year0 = leagueYear(state.date);
  let ovr0 = opts.ovr ?? p.ovr;
  if (team && opts.ovr == null) ovr0 += clamp(schemeOvr(p, team) - calcOvr(p.attrs, p.pos), -5, 5);
  const pot = Math.max(ovr0, opts.pot ?? p.pot);
  const H = 5; const proj = projectOvr(p.pos, p.age, ovr0, pot, H);
  const frac0 = seasonFraction(state);
  let avail0 = 1;
  if (p.inj?.seasonEnding) avail0 = 0;
  else if (p.inj?.weeksLeft && state.phase === 'REGULAR') avail0 = clamp(1 - p.inj.weeksLeft / Math.max(1, 19 - (state.week || 1)), 0, 1);
  else if (p.status === 'IR' && state.phase === 'REGULAR') avail0 = p.inj?.returnWeek ? clamp((19 - p.inj.returnWeek) / Math.max(1, 19 - (state.week || 1)), 0, 1) : 0.3;
  const min = state.meta.minSalary?.['0'] ?? 0.885;
  let surplus = 0, gtdLeft = 0, firstRound = p.draft?.round === 1 && !!p.contract?.rookie;
  let optionUsed = false;
  for (let t = 0; t < H; t++) {
    const y = year0 + t; const mv = marketApy(state, p.pos, proj[t], y) * (state.capByYear[year0] ?? 300) / (state.capByYear[y] ?? state.meta.cap[y] ?? (state.capByYear[year0] ?? 300));
    const cy = contractYear(p, y); const w = Math.pow(0.75, t) * (t === 0 ? frac0 : 1);
    const scaleBack = (state.capByYear[year0] ?? 300) / (state.capByYear[y] ?? state.meta.cap[y] ?? (state.capByYear[year0] ?? 300));
    if (cy && !cy.void) {
      const cost = (cy.base + cy.roster + cy.workout + (cy.incentives || 0)) * scaleBack;
      surplus += w * (mv * (t === 0 ? avail0 : 1) - cost);
      gtdLeft += (cy.gtd || 0) * (t === 0 ? frac0 : 1);
    } else if (!p.contract && t === 0) {
      surplus += w * (mv * avail0 - min) * 0.5;
    } else if (p.exp + t < 3) {
      surplus += w * (mv - min * 1.15);                    // exclusive rights: cheap control
    } else if (firstRound && !optionUsed && p.contract?.fifthYearOption !== 'declined' && p.exp + t <= 4) {
      optionUsed = true; surplus += w * mv * 0.4;          // fifth-year option
    } else {
      surplus += w * mv * (p.age + t <= 27 ? 0.09 : 0.03); // re-signing rights
    }
  }
  const posF = 0.45 + POS_VALUE[p.pos];
  const ageF = clamp(1 - 0.12 * (p.age - (PRIME_END[p.pos] - 2)), 0.2, 1);
  let talent = interp(ovr0, TALENT_PTS) * posF * ageF;
  if (p.age < 26) talent += Math.max(0, interp(proj[2], TALENT_PTS) - interp(ovr0, TALENT_PTS)) * 0.6 * posF;
  if (p.inj?.seasonEnding) talent *= 0.85; else if (p.inj) talent *= 0.95;
  let v = surplus * PTS_PER_M + talent;
  // clubs do not dump their own franchise players over an expensive contract
  if (team && (opts.own || p.team === team.id)) { if (p.pos === 'QB' && ovr0 >= 82) v = Math.max(v, talent); else if (ovr0 >= 88) v = Math.max(v, talent * 0.6); }
  if (v < 0) return Math.round(Math.max(v, -gtdLeft * PTS_PER_M));   // an acquirer can always cut a non-guaranteed deal
  if ((p.pers?.durability ?? 50) < 35) v *= 0.93;
  if (p.status === 'PS') v *= 0.6;
  if (p.pos === 'K' || p.pos === 'P' || p.pos === 'LS') v *= 0.3;
  if (team) {
    if (opts.own || p.team === team.id) {
      const top = topAt(teamPlayers(state, team.id), p.pos, Math.max(1, STARTERS[p.pos]), team);
      if (top.length < Math.max(1, STARTERS[p.pos]) || schemeOvr(p, team) >= top[top.length - 1]) v *= 1.08;   // a starter is harder to replace
    } else v *= 0.85 + 0.3 * needOf(state, team, p.pos) / 100;
    const strat = strategyOf(state, team);
    if (strat === 'contend') { if (p.age >= 28 && ovr0 >= 75) v *= 1.15; else if (p.age <= 23 && ovr0 < 72) v *= 0.9; }
    else if (strat === 'rebuild') { if (p.age >= 29) v *= 0.7; else if (p.age <= 25) v *= 1.12; }
    const b = pickBias(state, team);
    if (p.age >= 27) v *= 1 - b; else if (p.age <= 24) v *= 1 + b / 2;
  }
  return Math.round(v);
}

// ---------------------------------------------------------------------------------------------
// Pick value
// ---------------------------------------------------------------------------------------------
/** Season of the next draft that has not been held yet. */
export function nextDraftSeason(state: GameState): number {
  if (state.draft && !state.draft.done) return state.draft.season;
  let best = Infinity;
  for (const k of state.picks) if (!k.used && k.season < best && !(state.draft && state.draft.done && k.season <= state.draft.season)) best = k.season;
  return best === Infinity ? leagueYear(state.date) + 1 : best;
}
/** Draft-chart points for an overall pick number (interpolated and extended past the end of the chart). */
export function chartValue(state: GameState, overall: number): number {
  const dv = state.draftValues; const n = Math.max(1, overall);
  const lo = Math.floor(n), hi = Math.ceil(n);
  const at = (k: number): number => { const v = dv[String(k)]; if (v != null) return v; const last = dv['262'] ?? dv['256'] ?? 60; return last * Math.pow(0.6, (k - 262) / 32); };
  return lo === hi ? at(lo) : at(lo) + (at(hi) - at(lo)) * (n - lo);
}
/** Finds the DraftPick record for a traded-pick reference (prefers a non-compensatory pick, and one owned by `owner` when given). */
export function findPick(state: GameState, season: number, round: number, orig: string, owner?: string): DraftPick | undefined {
  let fallback: DraftPick | undefined;
  for (const k of state.picks) {
    if (k.season !== season || k.round !== round || k.orig !== orig || k.used) continue;
    if ((!owner || k.owner === owner) && !k.comp) return k;
    if (!owner || k.owner === owner) fallback = fallback ?? k;
  }
  return fallback;
}
/** Projected slot within a round (1 = first pick) for a team's own pick in a draft `yearsAhead` drafts away. */
export function projectedSlot(state: GameState, orig: string, yearsAhead = 0): number {
  const L = league(state); const rank = L.rank[orig] ?? 16.5;
  const r = state.teams[orig]?.record; const gp = r ? r.w + r.l + r.t : 0;
  const shrink = yearsAhead <= 0 ? 0.5 + 0.5 * Math.min(1, gp / 17) : yearsAhead === 1 ? 0.35 : 0.15;
  return 16.5 + (rank - 16.5) * shrink;
}
function conditionProb(state: GameState, c: PickCondition, orig: string): number {
  const pl = c.playerId ? state.players[c.playerId] : undefined;
  if (c.kind === 'snaps') return pl ? clamp((pl.ovr - 62) / 22, 0.1, 0.9) : 0.5;
  if (c.kind === 'probowl') return pl ? clamp((pl.ovr - 80) / 18, 0.03, 0.8) : 0.15;
  const t = pl?.team ?? orig;
  return clamp((projectedWinPct(state, t) - 0.3) * 1.6, 0.08, 0.9);
}
type PickRef = { season: number; round: number; orig: string; pick?: number; comp?: boolean; used?: string; condition?: PickCondition };
/**
 * Value of a draft pick in chart points. Uses the real pick number once the order is set; otherwise projects the slot from the
 * original club's record and strength. Each year into the future costs about one round. Conditional picks are valued at expected value.
 * `forTeam` applies that club's lean toward picks (GM profile, settings.aiFavor, strategy).
 */
export function pickValue(state: GameState, pick: PickRef, forTeam?: string): number {
  if (pick.used) return 0;
  const next = nextDraftSeason(state); const ahead = Math.max(0, pick.season - next);
  const raw = (round: number): number => {
    const n = pick.pick != null && round === pick.round && ahead === 0 ? pick.pick : (round - 1) * 32 + (pick.comp ? 33 : projectedSlot(state, pick.orig, ahead));
    return chartValue(state, n + 32 * ahead);
  };
  let v = raw(pick.round);
  const c = pick.condition;
  if (c) {
    const p = conditionProb(state, c, pick.orig);
    const met = c.upgradeRound ? raw(c.upgradeRound) : v;
    v = p * met + (1 - p) * (c.voidIfNot ? 0 : v);
  }
  const team = forTeam ? state.teams[forTeam] : undefined;
  if (team) {
    v *= 1 + pickBias(state, team);
    const strat = strategyOf(state, team);
    if (strat === 'rebuild') v *= 1.08; else if (strat === 'contend') v *= ahead ? 0.9 : 0.95;
  }
  return Math.round(v);
}

/** Value of one trade asset to a team (a pick swap is worth the difference between the two picks). `own` = the team is giving it up. */
export function assetValue(state: GameState, a: TradeAsset, forTeam?: string, own = false): number {
  if (a.t === 'player') {
    const v = playerValue(state, a.pid, forTeam, { own });
    return Math.round(v + (a.paidDown || 0) * PTS_PER_M);
  }
  const k = findPick(state, a.season, a.round, a.orig);
  const base = pickValue(state, { ...(k ?? { season: a.season, round: a.round, orig: a.orig }), condition: a.condition ?? k?.condition }, forTeam);
  if (!a.swapWith) return base;
  const o = findPick(state, a.swapWith.season, a.swapWith.round, a.swapWith.orig);
  return base - pickValue(state, o ?? a.swapWith, forTeam);
}
/** Value of a bundle: the best piece counts in full, further pieces count a little less each (quantity is not quality). */
export function packageValue(values: number[]): number {
  const W = [1, 0.93, 0.85, 0.76, 0.68, 0.6];
  let tot = 0, i = 0;
  for (const v of values.slice().sort((a, b) => b - a)) tot += v > 0 ? v * (W[i++] ?? 0.55) : v;
  return Math.round(tot);
}

const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];
/** Plain-text label of an asset, e.g. "WR John Doe" or "2027 2nd-round pick (from NYG)". */
export function describeAsset(state: GameState, a: TradeAsset, holder?: string): string {
  if (a.t === 'player') { const p = state.players[a.pid]; return p ? `${p.pos} ${p.name}` : 'unknown player'; }
  const k = findPick(state, a.season, a.round, a.orig);
  let s = `${a.season} ${ORD[a.round] ?? a.round + 'th'}-round pick`;
  if (k?.pick != null && state.draft && !state.draft.done && state.draft.season === a.season) s += ` (No. ${k.pick})`;
  if (holder && a.orig !== holder) s += ` (from ${a.orig})`;
  if (a.condition) s += `, conditional (${a.condition.text})`;
  if (a.swapWith) s += `, swapped for the ${a.swapWith.season} ${ORD[a.swapWith.round]}-round pick${a.swapWith.orig !== a.orig ? ` of ${a.swapWith.orig}` : ''}`;
  return s;
}
/** Changes the owner of a pick in state.picks and in the live draft order copy, if a draft is running. Mutates state. */
export function setPickOwner(state: GameState, k: DraftPick, owner: string) {
  const old = k.owner;
  const same = (o: DraftPick) => o !== k && o.season === k.season && o.round === k.round && o.orig === k.orig && !!o.comp === !!k.comp && o.pick === k.pick && o.owner === old && !o.used;
  const lists = [state.picks, state.draft ? state.draft.order : []];
  for (const list of lists) if (!list.includes(k)) { const twin = list.find(same); if (twin) twin.owner = owner; }
  k.owner = owner;
}
/** Stable per-pair jitter in [-1, 1] for small differences in taste between clubs. */
export const taste = (a: string, b: string) => hash01(a, b, 'taste') * 2 - 1;
