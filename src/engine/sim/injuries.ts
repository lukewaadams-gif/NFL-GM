// In-game injury table: plain descriptions with a realistic spread of weeks missed.
import type { Pos } from '../types';
import { rand } from '../rng';

interface InjDef { desc: string; w: number; lo: number; hi: number }
// Weights give roughly 63% of injuries at 1-3 weeks, 24% at 4-8, 13% longer (about 6% season-ending).
const TABLE: InjDef[] = [
  { desc: 'hamstring strain', w: 14, lo: 1, hi: 4 },
  { desc: 'ankle sprain', w: 13, lo: 1, hi: 3 },
  { desc: 'concussion', w: 10, lo: 1, hi: 2 },
  { desc: 'knee sprain', w: 7, lo: 1, hi: 4 },
  { desc: 'shoulder sprain', w: 6, lo: 1, hi: 3 },
  { desc: 'groin strain', w: 5, lo: 1, hi: 3 },
  { desc: 'calf strain', w: 5, lo: 1, hi: 4 },
  { desc: 'rib injury', w: 4, lo: 1, hi: 3 },
  { desc: 'quadriceps strain', w: 3, lo: 1, hi: 3 },
  { desc: 'back spasms', w: 3, lo: 1, hi: 2 },
  { desc: 'neck stinger', w: 2, lo: 1, hi: 1 },
  { desc: 'high ankle sprain', w: 6, lo: 3, hi: 7 },
  { desc: 'MCL sprain', w: 5, lo: 3, hi: 7 },
  { desc: 'turf toe', w: 2, lo: 2, hi: 5 },
  { desc: 'oblique strain', w: 2, lo: 2, hi: 4 },
  { desc: 'broken hand', w: 2, lo: 3, hi: 6 },
  { desc: 'torn meniscus', w: 2.2, lo: 4, hi: 9 },
  { desc: 'dislocated shoulder', w: 1.6, lo: 4, hi: 9 },
  { desc: 'fractured collarbone', w: 1.4, lo: 6, hi: 10 },
  { desc: 'broken fibula', w: 1.2, lo: 8, hi: 14 },
  { desc: 'Lisfranc injury', w: 0.9, lo: 10, hi: 18 },
  { desc: 'torn biceps', w: 0.8, lo: 14, hi: 22 },
  { desc: 'torn pectoral', w: 0.9, lo: 20, hi: 30 },
  { desc: 'torn ACL', w: 2.6, lo: 36, hi: 48 },
  { desc: 'torn Achilles', w: 1.3, lo: 40, hi: 52 },
  { desc: 'torn patellar tendon', w: 0.4, lo: 44, hi: 56 },
];
const TOTAL = TABLE.reduce((s, x) => s + x.w, 0);

/** Relative injury exposure by position (1 = average starter). */
export const POS_INJ_RISK: Record<Pos, number> = { QB: 0.55, RB: 1.4, FB: 1.0, WR: 1.1, TE: 1.05, OT: 0.9, OG: 0.9, C: 0.85, EDGE: 1.0, DT: 0.95, LB: 1.1, CB: 1.1, S: 1.05, K: 0.05, P: 0.05, LS: 0.1 };

/** Injury risk multiplier for a player: position exposure times durability (99 = iron man, 12 = fragile). Average is about 0.9. */
export function injuryRisk(pos: Pos, durability: number | undefined): number {
  return POS_INJ_RISK[pos] * (0.4 + (100 - (durability ?? 60)) / 100 * 1.25);
}

/** Rolls an injury that costs at least one week. Advances the RNG; mutates nothing else. weeks >= 20 is effectively season-ending. */
export function rollInjury(s: { rng: number }): { desc: string; weeks: number } {
  let r = rand(s) * TOTAL;
  let d = TABLE[0];
  for (const x of TABLE) { r -= x.w; if (r <= 0) { d = x; break; } }
  // Skew towards the short end of each range.
  const u = rand(s); const weeks = d.lo + Math.floor(Math.pow(u, 1.6) * (d.hi - d.lo + 1));
  return { desc: d.desc, weeks: Math.min(d.hi, weeks) };
}
