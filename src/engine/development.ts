import type { GameState, Player, Pos } from './types';
import { rand, randNorm, hash01 } from './rng';
import { clamp, ageOn } from './util';
import { refreshOvr } from './ratings';
import { expectedRole } from './morale';

const PEAK: Record<Pos, number> = { QB: 29, RB: 25.5, FB: 27, WR: 26.5, TE: 27.5, OT: 28, OG: 28, C: 28.5, EDGE: 26.5, DT: 27, LB: 26.5, CB: 26, S: 27, K: 31, P: 31, LS: 31 };
const DECLINE_START: Record<Pos, number> = { QB: 34, RB: 28, FB: 30, WR: 30, TE: 31, OT: 32, OG: 32, C: 32, EDGE: 30, DT: 31, LB: 30, CB: 29.5, S: 30.5, K: 37, P: 37, LS: 37 };
const PHYSICAL = ['spd', 'agi', 'str'];

export const skillKeys = (s: GameState, p: Player) => [...(s.meta.attrs[p.pos] ?? []), ...s.meta.ath];

/** Attributes the staff would pick to work on: the weakest of the ones that matter most at the position. */
export function suggestedFocus(s: GameState, p: Player): string {
  const w = s.meta.ovrWeights[p.pos] ?? {};
  let best = '', score = -1e9;
  for (const k of Object.keys(w)) { if (PHYSICAL.includes(k) && p.age > 25) continue; const sc = w[k] * (95 - (p.attrs[k] ?? 60)); if (sc > score) { score = sc; best = k; } }
  return best;
}

/** One development step. `scale` 1 = a full offseason; in-season weekly steps use a small fraction. */
export function developPlayer(s: GameState, p: Player, scale: number, snapsShare = 0.5): number {
  const before = p.ovr;
  const team = p.team ? s.teams[p.team] : undefined;
  const hc = team ? s.coaches[team.hc ?? ''] : undefined;
  const coord = team ? s.coaches[(['QB', 'RB', 'FB', 'WR', 'TE', 'OT', 'OG', 'C'].includes(p.pos) ? team.oc : ['K', 'P', 'LS'].includes(p.pos) ? team.stc : team.dc) ?? ''] : undefined;
  const strength = team ? s.staff[team.strength ?? ''] : undefined;
  const coachDev = ((hc?.ratings.development ?? 55) * 0.4 + (coord?.ratings.development ?? 55) * 0.6 - 60) / 40; // about -0.5..+0.9
  const gap = p.pot - p.ovr;
  const young = p.age < PEAK[p.pos];
  const focus = p.trainingFocus || (team ? suggestedFocus(s, p) : null);
  const keys = skillKeys(s, p);
  if (young && gap > 0) {
    const drive = (0.55 + p.pers.workEthic / 110) * (1 + coachDev * 0.35) * (0.7 + snapsShare * 0.6);
    const gain = clamp(gap * 0.3 * drive + randNorm(s, 0, 1.3), -1.5, Math.min(gap, 7)) * scale;
    for (const k of keys) {
      if (PHYSICAL.includes(k) && p.age > 24.5) continue;
      const cap = p.potAttrs?.[k] ?? 99;
      const mult = (k === focus ? 2.2 : 1) * (PHYSICAL.includes(k) ? 0.5 * (1 + ((strength?.ratings.physicalDev ?? 55) - 55) / 60) : 1) * (0.6 + rand(s) * 0.8);
      p.attrs[k] = clamp(p.attrs[k] + gain * mult, 25, cap);
    }
  } else if (p.age > DECLINE_START[p.pos]) {
    const yrs = p.age - DECLINE_START[p.pos];
    const loss = clamp(0.9 + yrs * 0.75 + randNorm(s, 0, 1.2), 0, 7) * scale * (1 - (p.pers.workEthic - 50) / 250);
    for (const k of keys) {
      const mult = PHYSICAL.includes(k) ? 1.5 : k === 'awr' ? -0.2 : 0.8;
      p.attrs[k] = clamp(p.attrs[k] - loss * mult * (0.6 + rand(s) * 0.8), 25, 99);
    }
    p.pot = Math.max(p.ovr, Math.round(p.pot - loss * 0.8));
  } else if (focus && scale > 0) {
    p.attrs[focus] = clamp(p.attrs[focus] + 0.6 * scale * (1 + coachDev * 0.5), 25, 99);
  }
  for (const k of keys) p.attrs[k] = Math.round(p.attrs[k] * 10) / 10;
  refreshOvr(p);
  return p.ovr - before;
}

/** Small weekly in-season development for young players who are playing. */
export function weeklyDevelopment(s: GameState) {
  for (const p of Object.values(s.players)) {
    if (!p.team || p.status === 'FA' || p.age >= PEAK[p.pos] || p.pot <= p.ovr) continue;
    const snaps = p.stats[String(s.season)]?.snaps ?? 0; const g = p.stats[String(s.season)]?.g ?? 0;
    developPlayer(s, p, 0.035, g ? clamp(snaps / (g * 60), 0, 1) : 0.15);
  }
}

/** Offseason: everyone ages a year, young players grow toward their potential, veterans decline. Returns notable changes on the user's team. */
export function offseasonDevelopment(s: GameState): { pid: string; delta: number }[] {
  const out: { pid: string; delta: number }[] = [];
  for (const p of Object.values(s.players)) {
    if (p.status === 'RET') continue;
    p.age = ageOn(p.bd, s.date, p.age + 1);
    const st = p.stats[String(s.season)]; const share = st?.g ? clamp((st.snaps ?? 0) / (17 * 60), 0, 1) : 0.1;
    const d = developPlayer(s, p, 1, share);
    p.exp += p.status !== 'FA' || (st?.g ?? 0) > 0 ? 1 : 0;
    p.role = expectedRole(p);
    (p.ratingHistory ??= []).push({ date: s.date, ovr: p.ovr, pot: p.pot });
    if (p.team === s.userTeam && Math.abs(d) >= 2) out.push({ pid: p.id, delta: d });
    // retirement
    if (p.age >= 33 && (p.status === 'FA' || p.ovr < 68) && hash01(p.id, 'retire', s.season) < (p.age - 31) * 0.12) { p.status = 'RET'; p.team = null; }
  }
  return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}
