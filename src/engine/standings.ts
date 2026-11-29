import type { GameState, Team, Game } from './types';

export interface StandRow { id: string; w: number; l: number; t: number; pct: number; pf: number; pa: number; divPct: number; confPct: number; sos: number; seed?: number }
const pct = (w: number, l: number, t: number) => (w + l + t === 0 ? 0 : (w + t / 2) / (w + l + t));

export function emptyRecord(): Team['record'] { return { w: 0, l: 0, t: 0, pf: 0, pa: 0, divW: 0, divL: 0, confW: 0, confL: 0, streak: 0 }; }

/** Apply a finished regular-season game to both teams' records. */
export function applyResult(s: GameState, g: Game) {
  if (g.type !== 'REG' || g.homeScore == null || g.awayScore == null) return;
  const h = s.teams[g.home], a = s.teams[g.away];
  const upd = (t: Team, o: Team, pf: number, pa: number) => {
    const r = t.record; r.pf += pf; r.pa += pa;
    const sameDiv = t.conf === o.conf && t.div === o.div, sameConf = t.conf === o.conf;
    if (pf > pa) { r.w++; if (sameDiv) r.divW++; if (sameConf) r.confW++; r.streak = r.streak >= 0 ? r.streak + 1 : 1; }
    else if (pf < pa) { r.l++; if (sameDiv) r.divL++; if (sameConf) r.confL++; r.streak = r.streak <= 0 ? r.streak - 1 : -1; }
    else { r.t++; r.streak = 0; }
  };
  upd(h, a, g.homeScore, g.awayScore); upd(a, h, g.awayScore, g.homeScore);
}

function h2h(s: GameState, a: string, b: string): number { // >0 if a leads the season series
  let d = 0;
  for (const g of s.games) {
    if (!g.played || g.type !== 'REG' || g.season !== s.season) continue;
    if (g.home === a && g.away === b) d += Math.sign(g.homeScore! - g.awayScore!);
    else if (g.home === b && g.away === a) d -= Math.sign(g.homeScore! - g.awayScore!);
  }
  return d;
}
export function strengthOfSchedule(s: GameState, id: string): number {
  let w = 0, n = 0;
  for (const g of s.games) {
    if (g.type !== 'REG' || g.season !== s.season) continue;
    const o = g.home === id ? g.away : g.away === id ? g.home : null; if (!o) continue;
    const r = s.teams[o].record; w += pct(r.w, r.l, r.t); n++;
  }
  return n ? w / n : 0.5;
}
export function row(s: GameState, t: Team): StandRow {
  const r = t.record;
  return { id: t.id, w: r.w, l: r.l, t: r.t, pct: pct(r.w, r.l, r.t), pf: r.pf, pa: r.pa, divPct: pct(r.divW, r.divL, 0), confPct: pct(r.confW, r.confL, 0), sos: strengthOfSchedule(s, t.id) };
}
// Simplified NFL tiebreak order: record, head-to-head, division record (same division), conference record, point differential.
export function cmp(s: GameState, sameDiv: boolean) {
  return (a: StandRow, b: StandRow) => b.pct - a.pct || h2h(s, b.id, a.id) || (sameDiv ? b.divPct - a.divPct : 0) || b.confPct - a.confPct || (b.pf - b.pa) - (a.pf - a.pa) || a.id.localeCompare(b.id);
}
export function divisionStandings(s: GameState, conf: string, div: string): StandRow[] {
  return Object.values(s.teams).filter(t => t.conf === conf && t.div === div).map(t => row(s, t)).sort(cmp(s, true));
}
export const DIVS = ['East', 'North', 'South', 'West'] as const;
export function conferenceSeeds(s: GameState, conf: string): StandRow[] {
  const winners: StandRow[] = [], rest: StandRow[] = [];
  for (const d of DIVS) { const st = divisionStandings(s, conf, d); winners.push(st[0]); rest.push(...st.slice(1)); }
  winners.sort(cmp(s, false)); rest.sort(cmp(s, false));
  const seeds = [...winners, ...rest];
  seeds.forEach((r, i) => (r.seed = i + 1));
  return seeds;
}
export function leagueTable(s: GameState): StandRow[] { return Object.values(s.teams).map(t => row(s, t)).sort(cmp(s, false)); }
export const recordStr = (r: { w: number; l: number; t: number }) => `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`;
