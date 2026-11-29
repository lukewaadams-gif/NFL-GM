// Depth charts: slot definitions, automatic depth-chart building, the lineup the game sim uses,
// and a few unit ratings for the UI and the AI.
import type { GameState, Player, Pos, Team, Attrs } from './types';
import { schemeOvr, setOvrWeights, ovrWeights } from './ratings';
import { SCHEME } from './schemes';

/** Depth-chart slots. Team.depth[slot] is an ordered list of player ids, best first. */
export const DEPTH_SLOTS = ['QB', 'RB', 'FB', 'WR', 'TE', 'LT', 'LG', 'C', 'RG', 'RT', 'EDGE', 'DT', 'LB', 'CB', 'S', 'K', 'P', 'LS', 'KR', 'PR'] as const;
export type DepthSlot = typeof DEPTH_SLOTS[number];
export const OL_SLOTS: DepthSlot[] = ['LT', 'LG', 'C', 'RG', 'RT'];

/** Natural position(s) for each slot (first is the natural one; KR/PR take skill players). */
export const SLOT_POS: Record<DepthSlot, Pos[]> = {
  QB: ['QB'], RB: ['RB'], FB: ['FB'], WR: ['WR'], TE: ['TE'],
  LT: ['OT', 'OG', 'C'], LG: ['OG', 'C', 'OT'], C: ['C', 'OG', 'OT'], RG: ['OG', 'C', 'OT'], RT: ['OT', 'OG', 'C'],
  EDGE: ['EDGE'], DT: ['DT'], LB: ['LB'], CB: ['CB'], S: ['S'], K: ['K'], P: ['P'], LS: ['LS'],
  KR: ['RB', 'WR', 'CB', 'S'], PR: ['WR', 'CB', 'RB', 'S'],
};
/** How many players are listed per slot by autoDepth. */
const SLOT_DEPTH: Record<DepthSlot, number> = { QB: 3, RB: 4, FB: 2, WR: 6, TE: 4, LT: 3, LG: 3, C: 3, RG: 3, RT: 3, EDGE: 5, DT: 5, LB: 6, CB: 6, S: 4, K: 1, P: 1, LS: 1, KR: 2, PR: 2 };

export type Front = '4-3' | '3-4';
/** Base front used for personnel: '3-4' plays 3 DT + 2 EDGE (as OLB) + 2 LB, '4-3' (and multiple fronts) 2 DT + 2 EDGE + 3 LB. */
export function frontOf(team: Team | undefined): Front { return SCHEME[team?.defScheme ?? '']?.front === '3-4' ? '3-4' : '4-3'; }
/** Number of starters per slot for a base front (offence is 11 personnel: 3 WR, 1 TE, 1 RB). */
export function slotStarters(front: Front): Record<DepthSlot, number> {
  return { QB: 1, RB: 1, FB: 0, WR: 3, TE: 1, LT: 1, LG: 1, C: 1, RG: 1, RT: 1, EDGE: 2, DT: front === '3-4' ? 3 : 2, LB: front === '3-4' ? 2 : 3, CB: 3, S: 2, K: 1, P: 1, LS: 1, KR: 1, PR: 1 };
}

/** True when a player cannot play this week (not on the active roster or carrying an injury with time left). */
export function isUnavailable(state: GameState, p: Player | undefined, teamId: string): boolean {
  if (!p || p.team !== teamId || p.status !== 'A') return true;
  const inj = p.inj; if (!inj) return false;
  if (inj.seasonEnding) return true;
  if (inj.weeksLeft != null) return inj.weeksLeft > 0;
  if (inj.returnWeek != null) return inj.returnWeek > state.week;
  return true;
}

const g = (a: Attrs, k: string) => a[k] ?? 50;
/** Penalty (rating points) for an offensive lineman playing a slot other than his own position. */
export function olSlotPenalty(p: Player, slot: DepthSlot): number {
  const want: Pos = slot === 'C' ? 'C' : slot === 'LG' || slot === 'RG' ? 'OG' : 'OT';
  if (p.pos === want) return 0;
  let pen = 12;
  if (p.pos === 'OT' && want === 'OG') pen = 4; else if (p.pos === 'OT' && want === 'C') pen = 8;
  else if (p.pos === 'OG' && want === 'OT') pen = 5; else if (p.pos === 'OG' && want === 'C') pen = 3;
  else if (p.pos === 'C' && want === 'OG') pen = 3; else if (p.pos === 'C' && want === 'OT') pen = 8;
  const xp = p.posXp?.[want] ?? 0;
  return pen * (1 - Math.min(100, xp) / 100);
}
function returnerScore(p: Player, punt: boolean): number {
  const a = p.attrs; const shifty = Math.max(a.elu ?? 0, a.yac ?? 0, (g(a, 'agi') + g(a, 'spd')) / 2 - 6);
  return punt ? g(a, 'spd') * 0.35 + g(a, 'agi') * 0.3 + shifty * 0.25 + Math.max(a.hnd ?? 0, a.rec ?? 0, a.bsk ?? 0, 60) * 0.1
    : g(a, 'spd') * 0.5 + shifty * 0.3 + g(a, 'agi') * 0.2;
}

function ensureWeights(state: GameState) { if (!ovrWeights('QB').dec && state.meta?.ovrWeights) setOvrWeights(state.meta); }

/** Builds a full depth chart for a team from its healthy active players. Pure: does not mutate anything. */
export function buildDepth(state: GameState, teamId: string): Record<string, string[]> {
  ensureWeights(state);
  const team = state.teams[teamId];
  const byPos: Partial<Record<Pos, { p: Player; r: number }[]>> = {};
  for (const id in state.players) {
    const p = state.players[id];
    if (p.team !== teamId || p.status !== 'A' || isUnavailable(state, p, teamId)) continue;
    (byPos[p.pos] ||= []).push({ p, r: schemeOvr(p, team) });
  }
  const sortF = (a: { p: Player; r: number }, b: { p: Player; r: number }) => b.r - a.r || (a.p.id < b.p.id ? -1 : 1);
  for (const k in byPos) byPos[k as Pos]!.sort(sortF);
  const depth: Record<string, string[]> = {};
  for (const s of DEPTH_SLOTS) depth[s] = [];
  for (const s of ['QB', 'RB', 'FB', 'WR', 'TE', 'EDGE', 'DT', 'LB', 'CB', 'S', 'K', 'P', 'LS'] as DepthSlot[])
    depth[s] = (byPos[s as Pos] || []).slice(0, SLOT_DEPTH[s]).map(x => x.p.id);
  // Offensive line: greedy by slot importance with cross-position penalties.
  const ol = [...(byPos.OT || []), ...(byPos.OG || []), ...(byPos.C || [])];
  const used = new Set<string>();
  const eff = (x: { p: Player; r: number }, s: DepthSlot) => x.r - olSlotPenalty(x.p, s);
  for (const s of ['LT', 'RT', 'C', 'LG', 'RG'] as DepthSlot[]) {
    let best: { p: Player; r: number } | null = null, bv = -1;
    for (const x of ol) { if (used.has(x.p.id)) continue; const v = eff(x, s); if (v > bv || (v === bv && best && x.p.id < best.p.id)) { bv = v; best = x; } }
    if (best) { used.add(best.p.id); depth[s] = [best.p.id]; }
  }
  for (const s of OL_SLOTS) {
    const bench = ol.filter(x => !used.has(x.p.id)).sort((a, b) => eff(b, s) - eff(a, s) || (a.p.id < b.p.id ? -1 : 1));
    for (const x of bench.slice(0, SLOT_DEPTH[s] - 1)) depth[s].push(x.p.id);
  }
  // Returners: fast, elusive players; regular starters are used only if clearly better.
  const starterIds = new Set<string>([...depth.WR.slice(0, 2), ...depth.RB.slice(0, 1), ...depth.CB.slice(0, 2), ...depth.S.slice(0, 2)]);
  for (const s of ['KR', 'PR'] as DepthSlot[]) {
    const cands: { id: string; v: number }[] = [];
    for (const pos of SLOT_POS[s]) for (const x of byPos[pos] || []) cands.push({ id: x.p.id, v: returnerScore(x.p, s === 'PR') - (starterIds.has(x.p.id) ? 5 : 0) });
    cands.sort((a, b) => b.v - a.v || (a.id < b.id ? -1 : 1));
    depth[s] = cands.slice(0, SLOT_DEPTH[s]).map(x => x.id);
  }
  return depth;
}

/**
 * Sets team.depth for a team from its healthy active players (status 'A', no blocking injury), rated in the team's scheme.
 * If team.depthLocked is set (the user ordered it by hand) the chart is only repaired: unavailable players are removed
 * and short slots are topped up from the automatic chart, keeping the user's order. Mutates state.teams[teamId].depth.
 */
export function autoDepth(state: GameState, teamId: string): void {
  const team = state.teams[teamId]; if (!team) return;
  const built = buildDepth(state, teamId);
  if (!team.depthLocked || !team.depth || !Object.keys(team.depth).length) { team.depth = built; return; }
  const out: Record<string, string[]> = {};
  const onLine = new Set<string>();
  for (const s of DEPTH_SLOTS) {
    const seen = new Set<string>();
    const cur = (team.depth[s] || []).filter(id => { if (seen.has(id) || isUnavailable(state, state.players[id], teamId)) return false; seen.add(id); return true; });
    out[s] = cur;
    if (OL_SLOTS.includes(s) && cur[0]) onLine.add(cur[0]);
  }
  for (const s of DEPTH_SLOTS) {
    const cur = out[s]; const isOl = OL_SLOTS.includes(s);
    if (isOl && !cur.length) { // promote the best lineman who is not already starting elsewhere
      const cand = [...built[s], ...OL_SLOTS.flatMap(o => built[o])].find(id => !onLine.has(id));
      if (cand) { cur.push(cand); onLine.add(cand); }
    }
    for (const id of built[s]) { if (cur.length >= SLOT_DEPTH[s]) break; if (!cur.includes(id) && !(isOl && onLine.has(id) && cur[0] !== id)) cur.push(id); }
  }
  team.depth = out;
}

/** The lineup the game sim uses: ordered, available players for every unit. */
export interface Lineup {
  teamId: string; front: Front;
  QB: Player[]; RB: Player[]; FB: Player[]; WR: Player[]; TE: Player[];
  OL: Player[];        // five starters in LT, LG, C, RG, RT order
  olBench: Player[];   // reserve linemen, best first
  EDGE: Player[]; DT: Player[]; LB: Player[]; CB: Player[]; S: Player[];
  K: Player; P: Player; LS: Player | null; KR: Player; PR: Player;
}

/**
 * Returns the lineup the sim will use for a team: team.depth with unavailable players dropped and any short unit
 * topped up from the automatic chart (and, in an emergency, from any healthy player). Does not mutate state.
 */
export function starters(state: GameState, teamId: string): Lineup {
  const team = state.teams[teamId];
  const need: Record<string, number> = { QB: 1, RB: 2, WR: 4, TE: 2, LT: 1, LG: 1, C: 1, RG: 1, RT: 1, EDGE: 3, DT: 3, LB: 3, CB: 4, S: 2, K: 1, P: 1, KR: 1, PR: 1 };
  let d: Record<string, string[]> = {};
  let ok = !!team?.depth;
  if (ok) for (const s of DEPTH_SLOTS) {
    const seen: string[] = [];
    for (const id of team.depth[s] || []) if (!seen.includes(id) && !isUnavailable(state, state.players[id], teamId)) seen.push(id);
    d[s] = seen; if (seen.length < (need[s] || 0)) ok = false;
  }
  if (!ok) {
    const built = buildDepth(state, teamId);
    for (const s of DEPTH_SLOTS) { const cur = d[s] || (d[s] = []); for (const id of built[s]) if (!cur.includes(id)) cur.push(id); }
  }
  const P = (ids: string[]) => ids.map(id => state.players[id]);
  const lu: Lineup = {
    teamId, front: frontOf(team), QB: P(d.QB), RB: P(d.RB), FB: P(d.FB), WR: P(d.WR), TE: P(d.TE), OL: [], olBench: [],
    EDGE: P(d.EDGE), DT: P(d.DT), LB: P(d.LB), CB: P(d.CB), S: P(d.S), K: null as any, P: null as any, LS: null, KR: null as any, PR: null as any,
  };
  const olUsed = new Set<string>();
  for (const s of OL_SLOTS) { const id = d[s].find(x => !olUsed.has(x)); if (id) { olUsed.add(id); lu.OL.push(state.players[id]); } else lu.OL.push(null as any); }
  for (const s of OL_SLOTS) for (const id of d[s]) if (!olUsed.has(id)) { olUsed.add(id); lu.olBench.push(state.players[id]); }
  // Emergency fill so the sim always has eleven a side.
  const pool: Player[] = [];
  const short = lu.OL.some(x => !x) || !lu.QB.length || !lu.RB.length || lu.WR.length < 3 || !lu.TE.length || lu.EDGE.length < 2 || lu.DT.length < 2 || lu.LB.length < 2 || lu.CB.length < 3 || lu.S.length < 2 || !d.K.length || !d.P.length;
  if (short) {
    const usedIds = new Set<string>();
    for (const u of [lu.QB.slice(0, 1), lu.RB.slice(0, 1), lu.WR.slice(0, 3), lu.TE.slice(0, 1), lu.OL, lu.EDGE.slice(0, 2), lu.DT.slice(0, 2), lu.LB.slice(0, 2), lu.CB.slice(0, 3), lu.S.slice(0, 2)]) for (const p of u) if (p) usedIds.add(p.id);
    for (const id in state.players) { const p = state.players[id]; if (!usedIds.has(id) && !isUnavailable(state, p, teamId)) pool.push(p); }
    pool.sort((a, b) => b.ovr - a.ovr || (a.id < b.id ? -1 : 1));
    if (pool.length + usedIds.size < 11) throw new Error(`Team ${teamId} cannot field a lineup`);
    const take = (prefer: Pos[]): Player => {
      let i = pool.findIndex(p => prefer.includes(p.pos)); if (i < 0) i = pool.findIndex(p => !['K', 'P', 'LS', 'QB'].includes(p.pos)); if (i < 0) i = 0;
      const p = pool[i]; if (pool.length > 1) pool.splice(i, 1); return p;
    };
    const fill = (arr: Player[], n: number, prefer: Pos[]) => { while (arr.length < n) arr.push(take(prefer)); };
    for (let i = 0; i < 5; i++) if (!lu.OL[i]) lu.OL[i] = lu.olBench.shift() || take(['OT', 'OG', 'C', 'TE', 'DT']);
    fill(lu.QB, 1, ['QB', 'WR', 'RB']); fill(lu.RB, 1, ['RB', 'FB', 'WR']); fill(lu.WR, 3, ['WR', 'TE', 'RB', 'CB']); fill(lu.TE, 1, ['TE', 'FB', 'OT', 'OG']);
    fill(lu.EDGE, 2, ['EDGE', 'LB', 'DT']); fill(lu.DT, 2, ['DT', 'EDGE', 'OG']); fill(lu.LB, 2, ['LB', 'S', 'EDGE']); fill(lu.CB, 3, ['CB', 'S', 'WR']); fill(lu.S, 2, ['S', 'CB', 'LB']);
  }
  lu.K = state.players[d.K[0]] || state.players[d.P[0]] || lu.S[0];
  lu.P = state.players[d.P[0]] || lu.K;
  lu.LS = state.players[d.LS[0]] || null;
  lu.KR = state.players[d.KR[0]] || lu.RB[lu.RB.length - 1] || lu.WR[lu.WR.length - 1];
  lu.PR = state.players[d.PR[0]] || lu.KR;
  return lu;
}

// ---- Composite ratings shared by the unit ratings below and the game sim ----
/** Pass-blocking composite for a lineman (or any blocker). */
export const rPassBlock = (a: Attrs) => g(a, 'pbk') * 0.6 + (a.anc ?? g(a, 'str')) * 0.2 + (a.tec ?? g(a, 'awr')) * 0.2;
/** Run-blocking composite; gap = power/gap scheme share (0 zone .. 1 gap). */
export const rRunBlock = (a: Attrs, gap: number) => {
  const rbk = g(a, 'rbk'); const pw = rbk * 0.6 + g(a, 'str') * 0.2 + (a.tec ?? g(a, 'awr')) * 0.2; const zn = (a.zon ?? rbk) * 0.5 + rbk * 0.25 + Math.min(99, g(a, 'agi') + 18) * 0.25;
  return pw * gap + zn * (1 - gap);
};
/** Pass-rush composite by position. */
export const rPassRush = (a: Attrs, pos: Pos) => pos === 'EDGE' ? g(a, 'prs') * 0.6 + g(a, 'bnd') * 0.22 + g(a, 'pmv') * 0.18
  : pos === 'DT' ? g(a, 'prs') * 0.62 + g(a, 'pmv') * 0.28 + g(a, 'str') * 0.1 : (a.blz ?? g(a, 'tck') - 8) * 0.7 + g(a, 'spd') * 0.3;
/** Run-defence composite by position. */
export const rRunDef = (a: Attrs, pos: Pos) => pos === 'DT' ? g(a, 'rdf') * 0.5 + g(a, 'shd') * 0.3 + g(a, 'str') * 0.2
  : pos === 'EDGE' ? g(a, 'rdf') * 0.6 + g(a, 'tck') * 0.2 + g(a, 'str') * 0.2
  : pos === 'LB' ? g(a, 'rdf') * 0.35 + g(a, 'shd') * 0.15 + g(a, 'tck') * 0.25 + g(a, 'ins') * 0.25
  : (a.rdf ?? g(a, 'tck') - 6) * 0.5 + g(a, 'tck') * 0.5;
/** Coverage composites (man, zone) by position. */
export const rMan = (a: Attrs, pos: Pos) => pos === 'CB' ? g(a, 'man') * 0.6 + g(a, 'spd') * 0.2 + g(a, 'prc') * 0.1 + g(a, 'agi') * 0.1
  : pos === 'S' ? g(a, 'man') * 0.65 + g(a, 'spd') * 0.35 : (a.cov ?? 55) * 0.7 + g(a, 'spd') * 0.3;
export const rZone = (a: Attrs, pos: Pos) => pos === 'CB' ? g(a, 'zcv') * 0.65 + g(a, 'awr') * 0.2 + g(a, 'spd') * 0.15
  : pos === 'S' ? g(a, 'zcv') * 0.5 + g(a, 'rng') * 0.35 + g(a, 'awr') * 0.15 : (a.cov ?? 55) * 0.7 + g(a, 'awr') * 0.3;
/** Receiving composite (getting open) for a WR, TE, RB or FB. */
export const rRoute = (a: Attrs, pos: Pos) => pos === 'WR' ? g(a, 'rte') * 0.5 + g(a, 'rel') * 0.2 + g(a, 'spd') * 0.2 + g(a, 'agi') * 0.1
  : pos === 'TE' ? g(a, 'rte') * 0.6 + g(a, 'spd') * 0.25 + g(a, 'agi') * 0.15 : (a.rec ?? a.rte ?? 55) * 0.6 + g(a, 'spd') * 0.2 + g(a, 'agi') * 0.2;

export interface UnitRatings { passOff: number; runOff: number; passPro: number; passRush: number; runDef: number; coverage: number; specialTeams: number; offense: number; defense: number; overall: number }
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 50);

/**
 * A handful of 0-99 unit ratings for a team's current lineup, for the UI and the AI:
 * passOff (QB + receivers), runOff (backs + run blocking), passPro, passRush, runDef, coverage, specialTeams,
 * plus offense / defense / overall blends. Does not mutate state.
 */
export function teamUnitRatings(state: GameState, teamId: string): UnitRatings {
  ensureWeights(state);
  const lu = starters(state, teamId); const team = state.teams[teamId];
  const gap = SCHEME[team?.offScheme ?? '']?.tend.runGap ?? 0.5;
  const fit = (p: Player) => (schemeOvr(p, team) - p.ovr) * 0.5;
  const qb = lu.QB[0], qa = qb.attrs;
  const qbR = g(qa, 'sac') * 0.25 + g(qa, 'mac') * 0.2 + g(qa, 'dac') * 0.12 + g(qa, 'dec') * 0.23 + g(qa, 'pkt') * 0.12 + g(qa, 'arm') * 0.08 + fit(qb);
  const recs = [...lu.WR.slice(0, 3), ...lu.TE.slice(0, 1)];
  const recW = [1, 0.85, 0.6, 0.6];
  let rs = 0, rw = 0; recs.forEach((p, i) => { const v = rRoute(p.attrs, p.pos) * 0.6 + (p.attrs.hnd ?? p.attrs.rec ?? 55) * 0.25 + (p.attrs.yac ?? 60) * 0.15 + fit(p); rs += v * recW[i]; rw += recW[i]; });
  const passPro = mean(lu.OL.map(p => rPassBlock(p.attrs) + fit(p)));
  const passOff = qbR * 0.55 + (rs / rw) * 0.33 + passPro * 0.12;
  const rb = lu.RB[0], ra = rb.attrs;
  const rbR = g(ra, 'vis') * 0.35 + g(ra, 'elu') * 0.25 + g(ra, 'pwr') * 0.15 + g(ra, 'spd') * 0.25 + fit(rb);
  const runBlk = mean(lu.OL.map(p => rRunBlock(p.attrs, gap) + fit(p))) * 0.85 + (lu.TE[0].attrs.rbk ?? 60) * 0.15;
  const runOff = rbR * 0.4 + runBlk * 0.6;
  const nDT = lu.front === '3-4' ? 3 : 2, nLB = lu.front === '3-4' ? 2 : 3;
  const passRush = mean(lu.EDGE.slice(0, 2).map(p => rPassRush(p.attrs, p.pos) + fit(p))) * 0.62 + mean(lu.DT.slice(0, 2).map(p => rPassRush(p.attrs, p.pos) + fit(p))) * 0.38;
  const runDef = mean(lu.DT.slice(0, nDT).map(p => rRunDef(p.attrs, p.pos) + fit(p))) * 0.34 + mean(lu.EDGE.slice(0, 2).map(p => rRunDef(p.attrs, p.pos) + fit(p))) * 0.22
    + mean(lu.LB.slice(0, nLB).map(p => rRunDef(p.attrs, p.pos) + fit(p))) * 0.34 + mean(lu.S.slice(0, 2).map(p => rRunDef(p.attrs, p.pos) + fit(p))) * 0.1;
  const cov = (p: Player) => (rMan(p.attrs, p.pos) + rZone(p.attrs, p.pos)) / 2 + fit(p);
  const coverage = mean(lu.CB.slice(0, 3).map(cov)) * 0.55 + mean(lu.S.slice(0, 2).map(cov)) * 0.28 + mean(lu.LB.slice(0, 2).map(cov)) * 0.17;
  const ka = lu.K.attrs, pa = lu.P.attrs;
  const specialTeams = (g(ka, 'kac') * 0.6 + g(ka, 'kpw') * 0.4) * 0.5 + (g(pa, 'ppw') * 0.5 + g(pa, 'pac') * 0.5) * 0.3 + returnerScore(lu.KR, false) * 0.1 + returnerScore(lu.PR, true) * 0.1;
  const offense = passOff * 0.62 + runOff * 0.38;
  const defense = coverage * 0.42 + passRush * 0.3 + runDef * 0.28;
  const r = (x: number) => Math.round(Math.max(25, Math.min(99, x)));
  return { passOff: r(passOff), runOff: r(runOff), passPro: r(passPro), passRush: r(passRush), runDef: r(runDef), coverage: r(coverage), specialTeams: r(specialTeams), offense: r(offense), defense: r(defense), overall: r(offense * 0.5 + defense * 0.45 + specialTeams * 0.05) };
}
