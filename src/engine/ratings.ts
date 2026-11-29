import type { Attrs, Pos, Player, PackMeta, GameState, Team } from './types';
import { SCHEME } from './schemes';
import { OFF_POS, DEF_POS } from './types';

let W: Record<string, Record<string, number>> = {};
export function setOvrWeights(meta: PackMeta) { W = meta.ovrWeights; }
export const ovrWeights = (pos: Pos) => W[pos] || {};

export function calcOvr(attrs: Attrs, pos: Pos, schemeId?: string | null): number {
  const base = W[pos]; if (!base) return 50;
  const fit = schemeId ? SCHEME[schemeId]?.fit[pos] : undefined;
  let num = 0, den = 0;
  for (const k in base) { const w = base[k] * (fit?.[k] ?? 1); num += (attrs[k] ?? 50) * w; den += w; }
  if (fit) for (const k in fit) if (!(k in base)) { const w = fit[k]! * 0.3; num += (attrs[k] ?? 50) * w; den += w; }
  return Math.round(num / den);
}
// Rating of a player playing `pos` (default: his own) in a team's scheme.
export function schemeIdFor(team: Team | undefined, pos: Pos): string | null {
  if (!team) return null;
  if (OFF_POS.includes(pos)) return team.offScheme;
  if (DEF_POS.includes(pos)) return team.defScheme;
  return null;
}
export function schemeOvr(p: { attrs: Attrs; pos: Pos }, team: Team | undefined): number { return calcOvr(p.attrs, p.pos, schemeIdFor(team, p.pos)); }
export function refreshOvr(p: Player) { p.ovr = calcOvr(p.attrs, p.pos); if (p.pot < p.ovr) p.pot = p.ovr; }
export function fitDelta(p: Player, team: Team | undefined): number { return schemeOvr(p, team) - p.ovr; }
export const teamOf = (s: GameState, p: Player) => (p.team ? s.teams[p.team] : undefined);

// Positional value used across contracts and trades (QB = 1).
export const POS_VALUE: Record<Pos, number> = { QB: 1, EDGE: 0.6, OT: 0.55, WR: 0.56, CB: 0.5, DT: 0.5, S: 0.36, LB: 0.36, OG: 0.4, C: 0.35, TE: 0.36, RB: 0.3, FB: 0.07, K: 0.12, P: 0.08, LS: 0.03 };
