import type { GameState, Staff, StaffRole, Coach, CoachRole, Personality } from './types';
import { rand, randInt, randNorm, pick, nextId } from './rng';
import { clamp, round } from './util';
import { FIRST, LAST } from './names';
import { OFF_SCHEMES, DEF_SCHEMES } from './schemes';

export const STAFF_LABEL: Record<StaffRole, string> = { SCOUT: 'Head Scout', TRAINER: 'Head Athletic Trainer', STRENGTH: 'Strength Coach', DOCTOR: 'Team Doctor' };
export const STAFF_RATINGS: Record<StaffRole, { key: string; label: string }[]> = {
  SCOUT: [{ key: 'nfl', label: 'NFL Players' }, { key: 'sec', label: 'SEC' }, { key: 'big10', label: 'Big Ten' }, { key: 'big12', label: 'Big 12' }, { key: 'acc', label: 'ACC' }],
  TRAINER: [{ key: 'rehabLegs', label: 'Rehab Legs' }, { key: 'rehabArms', label: 'Rehab Arms' }, { key: 'rehabBack', label: 'Rehab Back' }, { key: 'rehabOther', label: 'Rehab Other' }, { key: 'fatigue', label: 'Recovery' }],
  STRENGTH: [{ key: 'prevLegs', label: 'Prev. Legs' }, { key: 'prevArms', label: 'Prev. Arms' }, { key: 'prevBack', label: 'Prev. Back' }, { key: 'prevOther', label: 'Prev. Other' }, { key: 'physicalDev', label: 'Physical Dev.' }],
  DOCTOR: [{ key: 'diagnosis', label: 'Diagnosis' }, { key: 'draftMedical', label: 'Draft Medicals' }, { key: 'surgery', label: 'Surgery' }],
};
export const SCOUT_CONF_KEY: Record<string, string> = { SEC: 'sec', 'Big Ten': 'big10', 'Big 12': 'big12', ACC: 'acc', NFL: 'nfl' };

export function wordGrade(v: number): string {
  return v >= 93 ? 'Legendary' : v >= 85 ? 'Outstanding' : v >= 77 ? 'Excellent' : v >= 68 ? 'Good' : v >= 58 ? 'Average' : v >= 50 ? 'OK' : v >= 40 ? 'Fair' : 'Poor';
}
export function gradeColor(v: number): string {
  return v >= 93 ? '#5ad1ff' : v >= 85 ? '#38b6ff' : v >= 77 ? '#2fd4c0' : v >= 68 ? '#49d36b' : v >= 58 ? '#b9d34a' : v >= 50 ? '#e2c044' : v >= 40 ? '#f09a3e' : '#ef5350';
}

export function randomName(s: GameState): string { return `${pick(s, FIRST)} ${pick(s, LAST)}`; }
export function randomPersonality(s: GameState): Personality {
  const t = (m = 55, sd = 16) => Math.round(clamp(randNorm(s, m, sd), 5, 99));
  return { leadership: t(), workEthic: t(60), loyalty: t(), greed: t(50), winner: t(), intelligence: t(60), temperament: t(60), durability: t(60) };
}

// A staff member has an overall talent level plus individual strengths and weaknesses; a few are simply better across the board.
export function makeStaff(s: GameState, role: StaffRole, talent?: number): Staff {
  const base = talent ?? clamp(randNorm(s, 58, 13), 28, 92);
  const elite = rand(s) < 0.06 ? 10 : 0;
  const ratings: Record<string, number> = {};
  for (const r of STAFF_RATINGS[role]) ratings[r.key] = Math.round(clamp(randNorm(s, base + elite, 13), 20, 99));
  const avg = Object.values(ratings).reduce((a, b) => a + b, 0) / Object.values(ratings).length;
  const exp = clamp(Math.round(randNorm(s, 10, 8)), 0, 35);
  const scale = role === 'SCOUT' ? 1 : role === 'DOCTOR' ? 0.8 : 0.5;
  const salary = round(clamp((0.12 + Math.pow(Math.max(avg - 35, 0) / 60, 2.2) * 1.6) * scale * (0.85 + rand(s) * 0.3), 0.08, 2.5), 2);
  return {
    id: nextId(s, 'st'), name: randomName(s), role, team: null, age: clamp(28 + exp + randInt(s, 0, 8), 27, 72), exp, ratings,
    pref: role === 'SCOUT' ? round(clamp(randNorm(s, 0, 0.5), -1, 1), 2) : undefined,
    contract: { salary, years: 0 }, demand: { salary, years: randInt(s, 1, 4) }, pers: randomPersonality(s),
  };
}
export const staffOverall = (st: Staff) => { const v = Object.values(st.ratings); return Math.round(v.reduce((a, b) => a + b, 0) / v.length); };
export const SCOUT_PREF_LABEL = (p = 0) => (p <= -0.6 ? 'Highly Favor Tools' : p <= -0.2 ? 'Favor Tools' : p < 0.2 ? 'Neutral' : p < 0.6 ? 'Favor Production' : 'Highly Favor Production');

// Fictional coaching candidate (used to fill the hiring pool alongside real coordinators).
export function makeCoachCandidate(s: GameState, role: CoachRole, talent?: number): Coach {
  const base = talent ?? clamp(randNorm(s, 62, 9), 40, 88);
  const r = (m = base) => Math.round(clamp(randNorm(s, m, 7), 25, 97));
  const off = rand(s) < 0.5;
  const ratings: Record<string, number> = role === 'HC'
    ? { leadership: r(), gameMgmt: r(), offense: r(off ? base + 8 : base - 10), defense: r(off ? base - 10 : base + 8), development: r(), discipline: r(), ego: r(55), reputation: r(base - 8) }
    : { scheme: r(), playCalling: r(), development: r(), adaptability: r(), ego: r(50), reputation: r(base - 10) };
  const side = role === 'OC' ? 'off' : role === 'DC' ? 'def' : role === 'HC' ? (off ? 'off' : 'def') : 'st';
  const scheme = side === 'off' ? pick(s, OFF_SCHEMES).id : side === 'def' ? pick(s, DEF_SCHEMES).id : 'st';
  const rep = ratings.reputation;
  const salary = round(role === 'HC' ? 4 + Math.max(rep - 40, 0) / 59 * 10 : role === 'STC' ? 0.6 + Math.max(rep - 40, 0) / 59 * 1.4 : 1 + Math.max(rep - 40, 0) / 59 * 3.5, 2);
  return {
    id: nextId(s, 'cc'), name: randomName(s), role, team: null, age: randInt(s, 34, 62), scheme, playCaller: role === 'HC' ? (off ? 'offense' : 'defense') : 'yes',
    ratings, tend: {}, contract: { salary, years: 0 }, real: false, pers: randomPersonality(s),
    reputationText: role === 'HC' ? 'A candidate without a prior NFL head-coaching job.' : 'An assistant looking for a coordinator role.',
  };
}
export const coachOverall = (c: Coach) => {
  const r = c.ratings;
  if (c.role === 'HC') return Math.round(((r.leadership ?? 60) * 1.2 + (r.gameMgmt ?? 60) * 1.2 + Math.max(r.offense ?? 55, r.defense ?? 55) * 1.3 + (r.development ?? 60) + (r.discipline ?? 60) * 0.6) / 5.3);
  return Math.round(((r.scheme ?? 60) * 1.2 + (r.playCalling ?? 60) * 1.2 + (r.development ?? 60) + (r.adaptability ?? 60) * 0.8) / 4.2);
};
