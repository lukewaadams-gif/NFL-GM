// Draft class generation: fictional prospects, completion of real prospects from partial data, and the pre-draft calendar.
import type { GameState, Prospect, Pos, Attrs, Personality, PackMeta } from './types';
import { rand, randNorm, randInt, chance, weighted, shuffle, nextId, hashNorm, hash01 } from './rng';
import { clamp, round } from './util';

type Norm = (tag: string) => number;   // standard normal draw

const MIX: [Pos, number][] = [['QB', 18], ['RB', 30], ['FB', 2], ['WR', 56], ['TE', 24], ['OT', 34], ['OG', 28], ['C', 12], ['EDGE', 42], ['DT', 36], ['LB', 38], ['CB', 52], ['S', 34], ['K', 5], ['P', 5], ['LS', 4]];
const ATH: Record<Pos, [number, number, number]> = {   // typical spd, str, agi of a draftable player
  QB: [68, 60, 68], RB: [87, 68, 86], FB: [72, 78, 66], WR: [89, 58, 87], TE: [78, 72, 74], OT: [58, 86, 58], OG: [54, 88, 54], C: [55, 86, 56],
  EDGE: [79, 80, 76], DT: [62, 89, 60], LB: [81, 74, 77], CB: [90, 55, 89], S: [87, 62, 84], K: [55, 50, 55], P: [55, 50, 55], LS: [55, 65, 50],
};
const SIZE: Record<Pos, [number, number]> = {   // height (in), weight (lb)
  QB: [75, 220], RB: [70.5, 212], FB: [72, 240], WR: [72.5, 200], TE: [77, 250], OT: [77.5, 315], OG: [76, 315], C: [75, 305],
  EDGE: [76, 258], DT: [75, 305], LB: [73.5, 235], CB: [71.5, 193], S: [72.5, 205], K: [72, 195], P: [74, 210], LS: [74, 240],
};
const BOARD_ADJ: Record<Pos, number> = { QB: 3, EDGE: 1, OT: 1, CB: 1, WR: 1, DT: 0.5, RB: -2.5, S: -1.5, LB: -1.5, TE: -1.5, OG: -1.5, C: -2, FB: -8, K: -14, P: -14, LS: -18 };
const SCHOOLS: Record<string, string[]> = {
  SEC: ['Georgia', 'Alabama', 'LSU', 'Texas', 'Tennessee', 'Ole Miss', 'Florida', 'Texas A&M', 'Oklahoma', 'Auburn', 'South Carolina', 'Missouri', 'Arkansas', 'Kentucky', 'Mississippi State', 'Vanderbilt'],
  'Big Ten': ['Ohio State', 'Michigan', 'Penn State', 'Oregon', 'USC', 'Iowa', 'Wisconsin', 'Washington', 'Nebraska', 'Minnesota', 'UCLA', 'Illinois', 'Michigan State', 'Indiana', 'Maryland', 'Rutgers', 'Purdue', 'Northwestern'],
  'Big 12': ['Utah', 'Kansas State', 'Oklahoma State', 'TCU', 'Texas Tech', 'Iowa State', 'Baylor', 'Arizona State', 'Colorado', 'BYU', 'UCF', 'West Virginia', 'Kansas', 'Arizona', 'Cincinnati', 'Houston'],
  ACC: ['Clemson', 'Miami', 'Florida State', 'North Carolina', 'Louisville', 'Virginia Tech', 'NC State', 'Pittsburgh', 'SMU', 'Duke', 'Georgia Tech', 'Boston College', 'Syracuse', 'California', 'Stanford', 'Virginia', 'Wake Forest'],
  Other: ['Notre Dame', 'Boise State', 'Memphis', 'Tulane', 'Toledo', 'Appalachian State', 'James Madison', 'San Diego State', 'Fresno State', 'Western Kentucky', 'Liberty', 'UTSA', 'Air Force', 'Louisiana', 'Coastal Carolina', 'Marshall',
    'Western Michigan', 'Ohio', 'Wyoming', 'UNLV', 'South Alabama', 'Troy', 'Army', 'Navy', 'East Carolina', 'North Dakota State', 'South Dakota State', 'Montana State', 'Central Michigan', 'Georgia Southern', 'Texas State', 'Sam Houston', 'Villanova', 'Northern Iowa', 'Jackson State', 'Old Dominion'],
};
const FIRST = ('Jalen,Malik,Caleb,Tyler,Jordan,Cameron,Isaiah,Xavier,Marcus,Devin,Trey,Josh,Darius,Mason,Chase,Ethan,Noah,Elijah,Jaylen,Bryce,Cole,Drew,Luke,Micah,Kyle,Zach,Tre,Dante,Amari,Jamal,Andre,Nick,Brandon,Justin,Chris,Mike,Aaron,Derrick,Kendall,Quincy,'
  + 'Tariq,DeShawn,Rashad,Tyrell,Javon,Keon,Donovan,Garrett,Hunter,Tanner,Cooper,Carson,Grayson,Easton,Will,Jack,Max,Sam,Ben,Jake,Ryan,Connor,Dylan,Logan,Evan,Owen,Blake,Brady,Colton,Dalton,Wyatt,Landon,Parker,Reid,Tate,Beau,Jace,Kaden,Kobe,Kai,'
  + 'Emeka,Chidi,Olu,Tunde,Kwame,Abdul,Ibrahim,Sione,Tavita,Penei,Malakai,Nico,Mateo,Diego,Luis,Carlos,Andres,Javier,Rome,Zion,Ja\'Quan,De\'Andre,Tyrese,Terrance,Lamar,Demetrius,Cedric,Reggie,Travis,Shawn,Corey,Darnell,Montez,Jermaine,Dominic,Anthony,'
  + 'Vincent,Gabriel,Elias,Julian,Adrian,Miles,Nolan,Graham,Spencer,Preston,Peyton,Riley,Shane,Bo,Ty,JJ,CJ,TJ,DJ,AJ,RJ,KJ,Trevon,Davion,Keyshawn,Jaheim,Omarion,Zaire,Khalil,Rasheed,Jabari,Kamari,Tavion,Deon,Marquise,Lorenzo,Emmanuel,Isaac,Josiah,Jeremiah,'
  + 'Ezekiel,Solomon,Titus,Silas,Jude,Levi,Asher,Braxton,Camden,Dawson,Easton,Finn,Gage,Hayes,Jett,Knox,Lane,Maddox,Nash,Paxton,Rhett,Sawyer,Tucker,Walker,Zane').split(',');
const LAST = ('Williams,Johnson,Smith,Jones,Brown,Davis,Jackson,Harris,Robinson,Thomas,Walker,Allen,Young,King,Wright,Scott,Green,Baker,Adams,Nelson,Carter,Mitchell,Turner,Phillips,Campbell,Parker,Evans,Edwards,Collins,Stewart,Morris,Rogers,Reed,Cook,Morgan,'
  + 'Bell,Murphy,Bailey,Cooper,Richardson,Cox,Howard,Ward,Brooks,Watson,Wood,James,Bennett,Gray,Hughes,Price,Sanders,Long,Foster,Powell,Jenkins,Perry,Russell,Sullivan,Butler,Barnes,Fisher,Henderson,Coleman,Simmons,Patterson,Jordan,Reynolds,Hamilton,Graham,'
  + 'Wallace,Woods,Cole,West,Owens,Hayes,Gibson,Bryant,Ellis,Stevens,Murray,Ford,Marshall,McDonald,Harrison,Washington,Kennedy,Wells,Henry,Freeman,Webb,Tucker,Burns,Crawford,Boyd,Mason,Dixon,Hunt,Hicks,Holmes,Palmer,Robertson,Black,Daniels,Stone,Hawkins,'
  + 'Dunn,Perkins,Hudson,Spencer,Gardner,Payne,Pierce,Berry,Matthews,Arnold,Willis,Ray,Watkins,Olson,Carroll,Duncan,Hart,Cunningham,Bradley,Lane,Andrews,Riley,Armstrong,Carpenter,Weaver,Greene,Lawrence,Elliott,Chavez,Sims,Austin,Peters,Franklin,Lawson,'
  + 'Fields,Ryan,Banks,Oliver,Montgomery,Bishop,Harvey,Howell,Morrison,Hansen,Jacobs,Reid,Dean,Garrett,Burton,Fuller,Welch,Lucas,Miles,Craig,Lambert,Barrett,Holland,Douglas,Fleming,Jennings,Bates,Rhodes,Horton,Terry,Shelton,Sutton,Gregory,Barber,McCoy,'
  + 'Benson,Chambers,Vaughn,Frazier,Ware,Bolden,Tuiasosopo,Fa\'alogo,Mauigoa,Okafor,Okonkwo,Adebayo,Nwosu,Eze,Onyekachi,Diallo,Mensah,Boateng,Garcia,Martinez,Rodriguez,Hernandez,Lopez,Ramirez,Torres,Flores,Rivera,Castillo,Kowalski,Novak,Schmidt,Becker,'
  + 'Hoffman,Schneider,Larsen,Petersen,Lindqvist,O\'Brien,O\'Connor,Gallagher,Fitzgerald,Donovan,Callahan,McBride,McKinney,McAllister,Whitfield,Thibodeaux,Boudreaux,Landry,Hebert,Fontenot,Blackwell,Strickland,Pruitt,Tillman,Swinton,Gaines,Mosley,Battle,Samuel,Dotson').split(',');

/** Expected current overall of the n-th most talented player in a typical class (1 = best). */
export function rookieOvrCurve(rank: number): number {
  const pts: [number, number][] = [[1, 85], [5, 80.3], [12, 77.5], [32, 74], [64, 70.5], [100, 67.5], [150, 64.5], [200, 62], [260, 59.5], [330, 56.5], [420, 53], [600, 49]];
  if (rank <= 1) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (rank <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * (rank - x0) / (x1 - x0); }
  return 49;
}
function wOvr(meta: PackMeta, attrs: Attrs, pos: Pos): number {
  const w = meta.ovrWeights[pos]; if (!w) return 50; let num = 0, den = 0;
  for (const k in w) { num += (attrs[k] ?? 50) * w[k]; den += w[k]; }
  return Math.round(num / den);
}
const isAth = (k: string) => k === 'spd' || k === 'str' || k === 'agi';
function fitTo(meta: PackMeta, attrs: Attrs, pos: Pos, target: number) {
  const w = meta.ovrWeights[pos] || {};
  for (let i = 0; i < 12; i++) {
    const d = target - wOvr(meta, attrs, pos); if (d === 0) break;
    let moved = false;
    for (const k in attrs) if (!isAth(k) && k in w) { const nv = clamp(attrs[k] + d * (i < 4 ? 1.1 : 1), 28, 99); if (nv !== attrs[k]) moved = true; attrs[k] = nv; }
    if (!moved) for (const k in attrs) if (isAth(k) && k in w) attrs[k] = clamp(attrs[k] + d, 28, 99);
  }
  for (const k in attrs) attrs[k] = Math.round(attrs[k]);
  // rounding can leave the weighted mean one point off: nudge the heaviest skill
  for (let i = 0; i < 8; i++) { const d = target - wOvr(meta, attrs, pos); if (!d) break; const ks = Object.keys(attrs).filter(k => k in w && !isAth(k)).sort((a, b) => w[b] - w[a]); const k = ks[i % Math.max(1, ks.length)]; if (!k) break; attrs[k] = clamp(attrs[k] + Math.sign(d), 28, 99); }
}
function buildAttrs(meta: PackMeta, pos: Pos, ovr: number, gap: number, norm: Norm, tilt: Record<string, number> = {}): { attrs: Attrs; potAttrs: Attrs } {
  const keys = [...(meta.attrs[pos] || []), 'spd', 'str', 'agi', 'awr']; const attrs: Attrs = {};
  const ath = ATH[pos];
  for (const k of keys) {
    if (k === 'spd' || k === 'str' || k === 'agi') attrs[k] = clamp(ath[k === 'spd' ? 0 : k === 'str' ? 1 : 2] + (ovr - 68) * 0.2 + norm(k) * 3.8 + (tilt[k] || 0), 30, 99);
    else if (k === 'awr') attrs[k] = clamp(ovr - 4 + norm(k) * 5 + (tilt[k] || 0), 28, 99);
    else attrs[k] = clamp(ovr + norm(k) * 5 + (tilt[k] || 0), 28, 99);
  }
  fitTo(meta, attrs, pos, Math.round(ovr));
  const potAttrs: Attrs = {};
  for (const k of keys) potAttrs[k] = clamp(attrs[k] + gap * (isAth(k) ? 0.3 : k === 'awr' ? 1.3 : 1.1), 28, 99);
  fitTo(meta, potAttrs, pos, Math.min(99, Math.round(ovr + gap)));
  for (const k of keys) if (potAttrs[k] < attrs[k]) potAttrs[k] = attrs[k];
  return { attrs, potAttrs };
}
function personality(norm: Norm, awr: number, medical: number, character: number): Personality {
  const t = (tag: string, mean = 55, sd = 15) => Math.round(clamp(mean + norm(tag) * sd, 5, 99));
  return { leadership: t('lead'), workEthic: t('work', 58 - character * 0.15), loyalty: t('loy'), greed: t('greed', 50), winner: t('win'), intelligence: t('int', 35 + awr * 0.3, 12),
    temperament: t('temp', 60 - character * 0.3), durability: t('dur', 72 - medical * 0.6, 10) };
}
function gapFor(rank: number, age: number, z: number): number { return clamp(10.5 - 3 * Math.min(1, rank / 200) + (22 - age) * 0.8 + z * 2.5, 2, 16); }

/** Combine/pro-day numbers implied by a prospect's athletic ratings (stable per prospect; pro-day times run slightly faster). Pure. */
export function workoutNumbers(p: Prospect, proDay = false): { forty: number; bench: number; vertical: number; broad: number; cone: number; shuttle: number } {
  const n = (tag: string) => hashNorm(p.id, tag); const a = p.attrs; const ex = (a.spd + a.agi) / 2;
  return {
    forty: round(4.24 + (99 - a.spd) * 0.0222 + n('forty') * 0.025 - (proDay ? 0.02 : 0), 2),
    bench: Math.max(4, Math.round(12 + (a.str - 55) * 0.53 + n('bench') * 2)),
    vertical: round(28 + (ex - 60) / 3 + n('vert') * 1.5, 1),
    broad: Math.round(100 + (ex - 60) * 0.9 + n('broad') * 3),
    cone: round(7.9 - (a.agi - 50) * 0.024 + n('cone') * 0.06, 2),
    shuttle: round(4.75 - (a.agi - 50) * 0.0145 + n('shut') * 0.04, 2),
  };
}

function statLine(pos: Pos, ovr: number, a: Attrs, norm: Norm, yearBack: number): Record<string, number> {
  const q = clamp((ovr - 50) / 35, 0, 1.1) * (yearBack ? 0.8 : 1); const j = (tag: string, sd = 0.12) => 1 + norm(tag + yearBack) * sd;
  const g = clamp(Math.round(12.5 + norm('g' + yearBack) * 1.2), 6, 15); const R = Math.round;
  switch (pos) {
    case 'QB': { const att = R((300 + 170 * q) * j('att')); const pct = clamp(0.56 + ((a.sac + a.mac) / 2 - 55) * 0.0035 + norm('pct' + yearBack) * 0.02, 0.5, 0.76); const ypa = clamp(6.2 + q * 3 + norm('ypa' + yearBack) * 0.5, 5.5, 11);
      return { g, gs: g, att, cmp: R(att * pct), pyd: R(att * ypa), ptd: R(att * (0.035 + q * 0.04) * j('td')), int: R(att * (0.032 - q * 0.014) * j('int', 0.25)), car: R((40 + (a.mob - 50) * 2) * j('car')), ryd: R(Math.max(-40, (a.run - 55) * 14 * j('ryd', 0.3))), rtd: R(Math.max(0, (a.run - 55) / 6 * j('rtd', 0.4))) }; }
    case 'RB': case 'FB': { const car = R((pos === 'FB' ? 25 : 120 + 140 * q) * j('car')); const ypc = clamp(4 + q * 2.2 + norm('ypc' + yearBack) * 0.4, 3.2, 8); const rec = R((8 + (a.rec - 50) * 0.8) * j('rec', 0.3));
      return { g, gs: R(g * clamp(0.5 + q * 0.5, 0, 1)), car, ryd: R(car * ypc), rtd: R(car * (0.03 + q * 0.04) * j('td', 0.25)), rec: Math.max(0, rec), recyd: Math.max(0, R(rec * 8.5 * j('ry'))), rectd: Math.max(0, R(rec / 14)) }; }
    case 'WR': case 'TE': { const rec = R((pos === 'TE' ? 18 + 40 * q : 28 + 62 * q) * j('rec')); const ypr = clamp((pos === 'TE' ? 10.5 : 12) + (a.spd - 80) * 0.15 + q * 2 + norm('ypr' + yearBack), 8, 21);
      return { g, gs: R(g * clamp(0.5 + q * 0.5, 0, 1)), rec, recyd: R(rec * ypr), rectd: R(rec * (0.07 + q * 0.07) * j('td', 0.3)) }; }
    case 'OT': case 'OG': case 'C': return { g, gs: R(g * clamp(0.6 + q * 0.4, 0, 1)), sk: Math.max(0, R((5.5 - q * 4.5) * j('sk', 0.4))) };
    case 'EDGE': case 'DT': { const sacks = Math.max(0, round((pos === 'EDGE' ? 2 + 10 * q : 1 + 6 * q) * (0.6 + (a.prs ?? 60) / 150) * j('sacks', 0.3), 1));
      return { g, gs: R(g * clamp(0.5 + q * 0.5, 0, 1)), tkl: R((22 + 30 * q) * j('tkl')), tfl: round(sacks * 1.6 + 2 * j('tfl', 0.4), 1), sacks, ff: R(sacks / 4 * j('ff', 0.5)) }; }
    case 'LB': return { g, gs: R(g * clamp(0.5 + q * 0.5, 0, 1)), tkl: R((50 + 65 * q) * j('tkl')), tfl: round((4 + 8 * q) * j('tfl', 0.3), 1), sacks: round(Math.max(0, (1 + 4 * q) * ((a.blz ?? 60) / 70) * j('sacks', 0.4)), 1), ints: R(Math.max(0, q * 1.6 * j('ints', 0.6))), pd: R((2 + 4 * q) * j('pd', 0.4)) };
    case 'CB': case 'S': return { g, gs: R(g * clamp(0.5 + q * 0.5, 0, 1)), tkl: R((pos === 'S' ? 45 + 40 * q : 28 + 22 * q) * j('tkl')), ints: R(Math.max(0, (0.8 + 3 * q) * ((a.bsk ?? 60) / 70) * j('ints', 0.5))), pd: R((pos === 'CB' ? 5 + 9 * q : 3 + 5 * q) * j('pd', 0.3)), tfl: round((1 + 3 * q) * j('tfl', 0.5), 1) };
    case 'K': { const fga = R(22 * j('fga', 0.15)); return { g, fga, fgm: R(fga * clamp(0.62 + (a.kac - 50) * 0.006, 0.55, 0.96)), xpa: R(45 * j('xpa', 0.2)), xpm: R(45 * j('xpa', 0.2) * 0.98) }; }
    case 'P': { const punts = R(52 * j('punts', 0.15)); return { g, punts, puntyd: R(punts * (40 + (a.ppw - 50) * 0.16)) }; }
    default: return { g };
  }
}

const CLASS_AGE: Record<string, [number, number]> = { 'RS-So': [20.7, 21.5], Jr: [20.6, 21.7], Sr: [21.7, 23], 'RS-Sr': [22.8, 24.4] };
function pickSchool(state: GameState, rank: number): { school: string; conf: string } {
  const top = rank <= 100; const confs = ['SEC', 'Big Ten', 'Big 12', 'ACC', 'Other']; const w = top ? [30, 27, 12, 13, 18] : [22, 20, 14, 14, 30];
  const conf = weighted(state, confs, c => w[confs.indexOf(c)]); const list = SCHOOLS[conf];
  return { conf, school: weighted(state, list, s => 1 / Math.pow(list.indexOf(s) + 2, conf === 'Other' ? 0.35 : 0.6)) };
}
function makeProspect(state: GameState, season: number, pos: Pos, rank: number, ovrT: number, used: Set<string>): Prospect {
  const norm: Norm = () => randNorm(state);
  const under = chance(state, rank < 60 ? 0.55 : rank < 150 ? 0.4 : 0.25);
  const classYear = under ? (chance(state, 0.25) ? 'RS-So' : 'Jr') : chance(state, 0.35) ? 'RS-Sr' : 'Sr';
  const [a0, a1] = CLASS_AGE[classYear]; const age = round(a0 + rand(state) * (a1 - a0), 1);
  const st = pos === 'K' || pos === 'P' || pos === 'LS';
  const gap = st ? clamp(4 + randNorm(state) * 2.5, 0, 10) : gapFor(rank, age, randNorm(state));
  const { attrs, potAttrs } = buildAttrs(state.meta, pos, ovrT, gap, norm);
  const ovr = wOvr(state.meta, attrs, pos), pot = Math.max(ovr, wOvr(state.meta, potAttrs, pos));
  const medical = Math.round(Math.pow(rand(state), 2.5) * 100), character = Math.round(Math.pow(rand(state), 3) * 100);
  let name = ''; for (let i = 0; i < 20; i++) { name = `${FIRST[randInt(state, 0, FIRST.length - 1)]} ${LAST[randInt(state, 0, LAST.length - 1)]}`; if (!used.has(name)) break; }
  used.add(name);
  const { school, conf } = pickSchool(state, rank); const [h, w] = SIZE[pos];
  const stats = [{ season: season - 1, line: statLine(pos, ovr, attrs, norm, 0) }];
  if (classYear !== 'RS-So' || chance(state, 0.5)) stats.push({ season: season - 2, line: statLine(pos, ovr - 3, attrs, norm, 1) });
  return { id: nextId(state, `dp${season}_`), name, pos, school, conf, classYear, age, ht: Math.round(h + randNorm(state) * 1.3), wt: Math.round(w * (1 + randNorm(state) * 0.045) + (attrs.str - ATH[pos][1]) * 0.6),
    ovr, pot, attrs, potAttrs, pers: personality(norm, attrs.awr, medical, character), consensusRank: null, mediaGrade: ovr, combine: { done: false }, medical, character, collegeStats: stats, real: false, declared: !under };
}
function rankMedia(list: Prospect[], scoreOf: (p: Prospect) => number) {
  const s = list.map(p => ({ p, s: scoreOf(p) })).sort((a, b) => b.s - a.s);
  s.forEach((x, i) => { x.p.consensusRank = i + 1; });
}

/**
 * Generates a fictional draft class of about n prospects and adds it to state.prospects (advances the RNG). Returns the new prospects.
 * Position mix, schools (SEC, Big Ten, Big 12, ACC, Other), ages and sizes follow real classes; ratings follow rookieOvrCurve
 * (about five instant 80+ starters, first-round talents mostly 70-80 now with 82-92 potential, day-three talents 58-68).
 * The media board (consensusRank, mediaGrade) is the truth plus noise that grows down the board. Underclassmen start undeclared
 * (see declareAndTrim); combine numbers are hidden until the combine.
 */
export function generateDraftClass(state: GameState, season: number, n = 420): Prospect[] {
  const total = MIX.reduce((a, m) => a + m[1], 0); let posList: Pos[] = [];
  for (const [pos, c] of MIX) { const k = Math.max(1, Math.round(c * n / total)); for (let i = 0; i < k; i++) posList.push(pos); }
  posList = shuffle(state, posList);
  while (posList.length > n) { const i = posList.findIndex(p => !['K', 'P', 'LS', 'FB', 'QB', 'C'].includes(p)); posList.splice(i, 1); }
  while (posList.length < n) posList.push(weighted(state, MIX, m => m[1])[0]);
  const late = (p: Pos) => p === 'K' || p === 'P' || p === 'LS' || p === 'FB'; const cut = Math.min(Math.floor(n * 0.36), n - 20);
  for (let i = 0; i < cut; i++) if (late(posList[i])) { for (let t = 0; t < 200; t++) { const j = randInt(state, cut, n - 1); if (!late(posList[j])) { [posList[i], posList[j]] = [posList[j], posList[i]]; break; } } }
  const used = new Set<string>(Object.values(state.prospects).map(p => p.name)); const stIdx: Record<string, number> = {};
  const out: Prospect[] = [];
  posList.forEach((pos, i) => {
    const rank = i + 1; let target = rookieOvrCurve(rank) + randNorm(state) * 1.5;
    if (pos === 'K' || pos === 'P') { const k = (stIdx[pos] = (stIdx[pos] || 0) + 1); target = 77 - 3.2 * k + randNorm(state) * 2; }
    else if (pos === 'LS') { const k = (stIdx[pos] = (stIdx[pos] || 0) + 1); target = 66 - 3 * k + randNorm(state) * 2; }
    const p = makeProspect(state, season, pos, rank, clamp(target, 42, 90), used);
    out.push(p); state.prospects[p.id] = p;
  });
  const noise: Record<string, [number, number]> = {};
  out.forEach((p, i) => { const sd = 1.2 + (i + 1) / 70; noise[p.id] = [randNorm(state) * sd, randNorm(state) * sd]; p.mediaGrade = Math.round(clamp(p.ovr + noise[p.id][0], 40, 95)); });
  rankMedia(out, p => 0.5 * (p.ovr + noise[p.id][0]) + 0.5 * (p.pot + noise[p.id][1]) + BOARD_ADJ[p.pos] + (p.medical > 70 ? -1.5 : 0));
  return out;
}
/** One extra low-end prospect (used to fill out undrafted free agency). Adds it to state.prospects and returns it. */
export function generateFiller(state: GameState, season: number, pos: Pos, ovr: number): Prospect {
  const used = new Set<string>(); const p = makeProspect(state, season, pos, 500, ovr, used);
  p.declared = true; p.classYear = p.classYear === 'Jr' || p.classYear === 'RS-So' ? 'Sr' : p.classYear; p.consensusRank = null; p.mediaGrade = p.ovr; p.combine = { ...workoutNumbers(p, true), done: true };
  state.prospects[p.id] = p; return p;
}

export interface RealProspectSeed {
  id?: string; name: string; pos: Pos; school: string; conf: string; classYear: string; ht?: number | null; wt?: number | null; age?: number;
  consensusRank: number; stats?: { season: number; line: Record<string, number> }[]; notes?: string;
}
function statTilt(pos: Pos, line?: Record<string, number>): Record<string, number> {
  const t: Record<string, number> = {}; if (!line) return t;
  const z = (x: number, mean: number, sd: number) => clamp((x - mean) / sd, -1.7, 1.7) * 3; const g = Math.max(1, line.g || 12);
  if (pos === 'QB' && line.att > 80) { const pct = line.cmp / line.att, ypa = line.pyd / line.att; t.sac = z(pct, 0.64, 0.04); t.mac = z(pct, 0.64, 0.04) * 0.6; t.dac = z(ypa, 8, 1); t.arm = z(ypa, 8, 1) * 0.5; t.dec = -z((line.int || 0) / line.att, 0.024, 0.01);
    t.mob = z((line.ryd || 0) / g, 15, 20); t.run = z((line.ryd || 0) / g, 15, 20); }
  else if (pos === 'RB' && line.car > 40) { const ypc = line.ryd / line.car; t.vis = z(ypc, 5.4, 0.8); t.elu = z(ypc, 5.4, 0.8) * 0.7; t.rec = z((line.rec || 0) / g, 1.8, 1.2); t.pwr = z((line.rtd || 0) / g, 0.7, 0.4) * 0.6; }
  else if ((pos === 'WR' || pos === 'TE') && line.rec > 10) { const ypr = line.recyd / line.rec; t.cit = z(ypr, pos === 'WR' ? 14 : 11.5, 2.2); t.spd = z(ypr, pos === 'WR' ? 14 : 11.5, 2.2) * 0.5; t.hnd = z(line.rec / g, pos === 'WR' ? 4.8 : 3, 1.5); t.rte = z(line.rec / g, pos === 'WR' ? 4.8 : 3, 1.5) * 0.7; t.yac = z((line.rectd || 0) / g, 0.55, 0.3) * 0.5; }
  else if (pos === 'EDGE' || pos === 'DT') { t.prs = z((line.sacks || 0) / g, pos === 'EDGE' ? 0.6 : 0.3, 0.3); t.rdf = z((line.tfl || 0) / g, pos === 'EDGE' ? 1 : 0.7, 0.4); t.tck = z((line.tkl || 0) / g, 3.2, 1.2); }
  else if (pos === 'LB') { t.tck = z((line.tkl || 0) / g, 7, 2); t.blz = z((line.sacks || 0) / g, 0.25, 0.2); t.cov = z(((line.ints || 0) + (line.pd || 0)) / g, 0.4, 0.25); t.rdf = z((line.tfl || 0) / g, 0.7, 0.35); }
  else if (pos === 'CB' || pos === 'S') { t.bsk = z((line.ints || 0) / g, 0.2, 0.15); t.zcv = z((line.pd || 0) / g, pos === 'CB' ? 0.8 : 0.45, 0.35); t.tck = z((line.tkl || 0) / g, pos === 'CB' ? 3.3 : 5.5, 1.5); }
  return t;
}
/**
 * Turns partial real data into a full Prospect (real:true, declared). Pure and deterministic (stable hash of the name; no RNG use);
 * the caller stores it in state.prospects. Current rating follows rookieOvrCurve(consensusRank) with noise that grows down the
 * board, potential follows from rank and age, and the last college stat line tilts individual attributes.
 */
export function completeRealProspect(state: GameState, seed: RealProspectSeed): Prospect {
  const id = seed.id ?? 'rp_' + seed.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const norm: Norm = tag => hashNorm(id, tag); const rank = Math.max(1, seed.consensusRank);
  const st = seed.pos === 'K' || seed.pos === 'P' || seed.pos === 'LS';
  const mediaOvr = st ? clamp(78 - rank / 25, 58, 76) : rookieOvrCurve(rank) - BOARD_ADJ[seed.pos] * 0.4;
  const ovrT = clamp(mediaOvr + norm('truth') * (1.2 + rank / 70), 42, 90);
  const under = /so|jr|junior|soph/i.test(seed.classYear) && !/sr|senior/i.test(seed.classYear);
  const age = seed.age ?? round((under ? 21.1 : 22.6) + (hash01(id, 'age') - 0.5) * 1.2, 1);
  const gap = st ? clamp(4 + norm('gap') * 2.5, 0, 10) : gapFor(rank, age, norm('gap'));
  const last = seed.stats?.slice().sort((a, b) => b.season - a.season)[0]?.line;
  const { attrs, potAttrs } = buildAttrs(state.meta, seed.pos, ovrT, gap, norm, statTilt(seed.pos, last));
  const ovr = wOvr(state.meta, attrs, seed.pos), pot = Math.max(ovr, wOvr(state.meta, potAttrs, seed.pos));
  const medical = Math.round(Math.pow(hash01(id, 'med'), 2.5) * 100), character = Math.round(Math.pow(hash01(id, 'chr'), 3) * 100);
  const [h, w] = SIZE[seed.pos];
  return { id, name: seed.name, pos: seed.pos, school: seed.school, conf: seed.conf, classYear: seed.classYear, age, ht: seed.ht ?? Math.round(h + norm('ht') * 1.3), wt: seed.wt ?? Math.round(w * (1 + norm('wt') * 0.045)),
    ovr, pot, attrs, potAttrs, pers: personality(norm, attrs.awr, medical, character), consensusRank: seed.consensusRank, mediaGrade: Math.round(mediaOvr), combine: { done: false }, medical, character,
    collegeStats: seed.stats, notes: seed.notes, real: true, declared: true };
}

/**
 * Keeps the upcoming class in step with the calendar; safe to call every day (each step runs once per draft season, tracked in state.flags).
 * - from 15 January: underclassmen declare (the better the prospect, the likelier) or go back to school and are removed, with board/watch lists cleaned;
 * - from 27 February: combine results are revealed for invited prospects (top ~330 of the media board; some skip drills) and the media board reacts;
 * - from 25 March: pro days fill in the remaining workouts.
 * Mutates state.prospects, state.scouting lists and state.flags. Returns what happened today.
 */
export function declareAndTrim(state: GameState, season?: number): { declared: string[]; returned: string[]; combine: boolean; proDays: boolean } {
  const Y = season ?? (state.draft && !state.draft.done ? state.draft.season : state.picks.reduce((m, k) => (!k.used && k.season < m ? k.season : m), 9999));
  const res = { declared: [] as string[], returned: [] as string[], combine: false, proDays: false };
  if (Y === 9999) return res;
  const pool = () => Object.values(state.prospects).filter(p => !p.drafted);
  if (state.date >= `${Y}-01-15` && !state.flags[`class${Y}_declared`]) {
    state.flags[`class${Y}_declared`] = true;
    for (const p of pool()) {
      if (p.declared !== false) { p.declared = true; continue; }
      const r = p.consensusRank ?? 400;
      if (p.real || chance(state, r <= 60 ? 0.95 : r <= 150 ? 0.8 : r <= 260 ? 0.65 : 0.5)) { p.declared = true; res.declared.push(p.id); }
      else { res.returned.push(p.id); delete state.prospects[p.id]; }
    }
    if (res.returned.length) {
      const gone = new Set(res.returned); const sc = state.scouting;
      if (sc) { sc.board = sc.board.filter(x => !gone.has(x)); sc.watch = sc.watch.filter(x => !gone.has(x)); sc.dnd = sc.dnd.filter(x => !gone.has(x)); }
      const rest = pool().sort((a, b) => (a.consensusRank ?? 999) - (b.consensusRank ?? 999)); rest.forEach((p, i) => { p.consensusRank = i + 1; });
    }
  }
  if (state.date >= `${Y}-02-27` && !state.flags[`class${Y}_combine`]) {
    state.flags[`class${Y}_combine`] = true; res.combine = true;
    const list = pool();
    for (const p of list) {
      if ((p.consensusRank ?? 999) > 330 || p.pos === 'LS') continue;
      const w = workoutNumbers(p); const c: NonNullable<Prospect['combine']> = { done: true };
      const kick = p.pos === 'K' || p.pos === 'P';
      (['forty', 'bench', 'vertical', 'broad', 'cone', 'shuttle'] as const).forEach(k => { if (!kick && hash01(p.id, 'skip', k) < (p.medical > 75 ? 0.5 : 0.78)) c[k] = w[k]; });
      p.combine = c;
    }
    // the media board reacts to workouts: fast risers, slow fallers
    rankMedia(list, p => { const r = p.consensusRank ?? 400; const z = p.combine?.forty != null ? clamp((p.attrs.spd - ATH[p.pos][0] - (p.ovr - 68) * 0.2) / 3.8, -2, 2) : 0; return -r + z * (2 + r * 0.035); });
  }
  if (state.date >= `${Y}-03-25` && !state.flags[`class${Y}_prodays`]) {
    state.flags[`class${Y}_prodays`] = true; res.proDays = true;
    for (const p of pool()) {
      if (p.pos === 'LS' || p.pos === 'K' || p.pos === 'P' || p.medical > 88) { p.combine = { ...(p.combine || {}), done: true }; continue; }
      const w = workoutNumbers(p, true); const c: NonNullable<Prospect['combine']> = { ...(p.combine || {}), done: true };
      (['forty', 'bench', 'vertical', 'broad', 'cone', 'shuttle'] as const).forEach(k => { if (c[k] == null) c[k] = w[k]; });
      p.combine = c;
    }
  }
  return res;
}
