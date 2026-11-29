import type { Pos, CoachTendencies } from './types';

// A scheme changes how much each attribute matters at each position ("scheme fit"),
// and sets default tendencies for the game simulation.
export interface Scheme {
  id: string; side: 'off' | 'def'; name: string; blurb: string; front?: '4-3' | '3-4' | 'multiple';
  fit: Partial<Record<Pos, Record<string, number>>>;  // multipliers on the default overall weights
  tend: Partial<CoachTendencies>;
}

export const SCHEMES: Scheme[] = [
  { id: 'wide_zone', side: 'off', name: 'Wide Zone / Play-Action', blurb: 'Outside-zone runs with bootlegs and play-action off the same looks. Wants mobile linemen, a decisive back and receivers who block.',
    fit: { OT: { zon: 2.2, agi: 1.8, anc: 0.7 }, OG: { zon: 2.2, agi: 1.8, str: 0.7 }, C: { zon: 2.2, agi: 1.6 }, RB: { vis: 1.5, spd: 1.2, pwr: 0.7 }, WR: { blk: 3, yac: 1.4, rte: 1.1 }, TE: { rbk: 1.4, yac: 1.3 }, QB: { mac: 1.2, mob: 1.4, dec: 1.1, arm: 0.8 }, FB: { rbk: 1.3, rec: 1.4 } },
    tend: { passRate: 0.55, playAction: 0.32, motion: 0.7, shotgun: 0.45, deepRate: 0.11, runGap: 0.15, pace: 30 } },
  { id: 'west_coast', side: 'off', name: 'West Coast', blurb: 'Timing passes, short and intermediate throws, yards after the catch. Wants an accurate quarterback and precise route runners.',
    fit: { QB: { sac: 1.5, mac: 1.2, dec: 1.2, arm: 0.7 }, WR: { rte: 1.4, yac: 1.3, hnd: 1.1, spd: 0.8 }, TE: { rte: 1.3, hnd: 1.2 }, RB: { rec: 1.8 }, OT: { pbk: 1.1 } },
    tend: { passRate: 0.6, playAction: 0.24, motion: 0.55, shotgun: 0.62, deepRate: 0.09, runGap: 0.4, pace: 29 } },
  { id: 'spread', side: 'off', name: 'Spread / RPO', blurb: 'Shotgun, three and four receivers, run-pass options and quarterback runs. Wants a mobile passer and receivers who win in space.',
    fit: { QB: { mob: 2.2, run: 3, dec: 1.2, pkt: 0.8 }, WR: { spd: 1.3, yac: 1.4, rel: 1.1 }, RB: { elu: 1.3, rec: 1.3 }, OT: { agi: 1.3, pbk: 1.1 }, OG: { agi: 1.2 }, TE: { rte: 1.2, rbk: 0.8 } },
    tend: { passRate: 0.6, playAction: 0.22, motion: 0.5, shotgun: 0.85, deepRate: 0.12, runGap: 0.45, pace: 27, noHuddle: 0.15 } },
  { id: 'vertical', side: 'off', name: 'Vertical / Air Coryell', blurb: 'Deep drops and downfield shots off a power running game. Wants a big arm, tackles who hold up and receivers who win deep.',
    fit: { QB: { arm: 1.8, dac: 1.8, pkt: 1.3, sac: 0.8 }, WR: { spd: 1.4, cit: 1.4, rel: 1.2, yac: 0.7 }, OT: { pbk: 1.4, anc: 1.3 }, OG: { pbk: 1.2, anc: 1.2 }, TE: { cit: 1.3, pbk: 1.3 }, RB: { pbk: 1.8, pwr: 1.2 } },
    tend: { passRate: 0.58, playAction: 0.2, motion: 0.4, shotgun: 0.6, deepRate: 0.16, runGap: 0.6, pace: 30 } },
  { id: 'erhardt_perkins', side: 'off', name: 'Erhardt-Perkins', blurb: 'Concept-based and matchup-driven; changes week to week. Wants smart players at quarterback, center and slot.',
    fit: { QB: { dec: 1.6, awr: 1.6, sac: 1.2, pkt: 1.2 }, WR: { rte: 1.4, awr: 1.5, hnd: 1.2 }, TE: { rte: 1.2, rbk: 1.2, awr: 1.3 }, C: { awr: 1.5 }, RB: { rec: 1.4, pbk: 1.4 } },
    tend: { passRate: 0.57, playAction: 0.22, motion: 0.5, shotgun: 0.6, deepRate: 0.1, runGap: 0.6, pace: 29 } },
  { id: 'power_run', side: 'off', name: 'Power / Gap Run', blurb: 'Downhill gap runs, pulling guards and heavy personnel. Wants maulers up front and a physical back.',
    fit: { OG: { rbk: 1.6, str: 1.5, zon: 0.5 }, OT: { rbk: 1.5, str: 1.4, zon: 0.5 }, C: { rbk: 1.4, str: 1.3 }, RB: { pwr: 1.7, vis: 1.2, elu: 0.8 }, TE: { rbk: 1.8, rte: 0.7 }, FB: { rbk: 1.6 }, QB: { dec: 1.2, mob: 1.1 }, WR: { blk: 2.5, cit: 1.2 } },
    tend: { passRate: 0.5, playAction: 0.28, motion: 0.45, shotgun: 0.4, deepRate: 0.12, runGap: 0.85, pace: 31 } },

  { id: 'two_high', side: 'def', name: 'Two-High Match (Fangio)', blurb: 'Light boxes, disguised two-deep shells and match-zone coverage. Wants rangy safeties, zone corners and linemen who win without help.', front: '3-4',
    fit: { S: { rng: 1.6, zcv: 1.4, awr: 1.3 }, CB: { zcv: 1.5, man: 0.8, awr: 1.2 }, LB: { cov: 1.4, ins: 1.3 }, EDGE: { prs: 1.2, drp: 2 }, DT: { rdf: 1.4, shd: 1.3 } },
    tend: { blitz: 0.2, manCov: 0.22, lightBox: 0.7, twoHigh: 0.7 } },
  { id: 'cover3', side: 'def', name: 'Single-High Cover 3', blurb: 'One deep safety, press-bail corners and a fast front. Wants long corners, a centre-field safety and a box safety.', front: '4-3',
    fit: { CB: { prc: 1.8, zcv: 1.3, spd: 1.1 }, S: { rng: 1.5, tck: 1.2, rdf: 1.2 }, LB: { spd: 1.4, tck: 1.2 }, EDGE: { prs: 1.3, bnd: 1.3 }, DT: { prs: 1.2 } },
    tend: { blitz: 0.22, manCov: 0.25, lightBox: 0.3, twoHigh: 0.25 } },
  { id: 'pressure', side: 'def', name: 'Pressure / Blitz-Heavy', blurb: 'Simulated pressures and all-out blitzes from every level. Wants man corners and blitzing linebackers and safeties.', front: 'multiple',
    fit: { CB: { man: 1.7, prc: 1.4, zcv: 0.7 }, S: { man: 1.4, tck: 1.2 }, LB: { blz: 2.2, spd: 1.2 }, EDGE: { prs: 1.2, pmv: 1.2 }, DT: { prs: 1.3 } },
    tend: { blitz: 0.4, manCov: 0.45, lightBox: 0.35, twoHigh: 0.4 } },
  { id: 'wide9', side: 'def', name: '4-3 Attack Front', blurb: 'Four linemen get upfield on every snap; zone behind. Wants speed rushers and penetrating tackles.', front: '4-3',
    fit: { EDGE: { prs: 1.5, bnd: 1.6, spd: 1.3, rdf: 0.7 }, DT: { prs: 1.6, pmv: 1.2, rdf: 0.8 }, LB: { tck: 1.3, rdf: 1.3, ins: 1.2 }, CB: { zcv: 1.3 }, S: { zcv: 1.2, tck: 1.2 } },
    tend: { blitz: 0.17, manCov: 0.28, lightBox: 0.4, twoHigh: 0.5 } },
  { id: 'three_four', side: 'def', name: '3-4 Two-Gap', blurb: 'Big linemen hold blocks so linebackers make plays. Wants a nose tackle, stout ends and versatile outside linebackers.', front: '3-4',
    fit: { DT: { rdf: 1.7, shd: 1.6, str: 1.5, prs: 0.7 }, EDGE: { rdf: 1.4, drp: 2.5, pmv: 1.2 }, LB: { shd: 1.5, tck: 1.3, rdf: 1.3 }, S: { tck: 1.2 }, CB: { man: 1.2 } },
    tend: { blitz: 0.28, manCov: 0.35, lightBox: 0.25, twoHigh: 0.4 } },
  { id: 'multiple', side: 'def', name: 'Multiple / Hybrid', blurb: 'Changes fronts and coverages by opponent, with heavy disguise. Wants smart, versatile defenders at every level.', front: 'multiple',
    fit: { S: { awr: 1.6, zcv: 1.2, man: 1.2, rng: 1.2 }, LB: { ins: 1.5, cov: 1.3, blz: 1.3 }, CB: { awr: 1.4 }, EDGE: { drp: 1.8, rdf: 1.2 }, DT: { shd: 1.2, prs: 1.1 } },
    tend: { blitz: 0.3, manCov: 0.32, lightBox: 0.5, twoHigh: 0.55 } },
];
export const SCHEME: Record<string, Scheme> = Object.fromEntries(SCHEMES.map(s => [s.id, s]));
export const OFF_SCHEMES = SCHEMES.filter(s => s.side === 'off');
export const DEF_SCHEMES = SCHEMES.filter(s => s.side === 'def');

export const DEFAULT_TEND: CoachTendencies = {
  passRate: 0.57, deepRate: 0.12, playAction: 0.24, motion: 0.5, shotgun: 0.62, noHuddle: 0.08, screen: 0.06, fourthDown: 0.5, pace: 29,
  blitz: 0.27, manCov: 0.32, lightBox: 0.4, twoHigh: 0.45, runGap: 0.5,
};
