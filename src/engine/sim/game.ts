// Play-by-play game simulation. Every snap is resolved from the players on the field:
// protection vs rush, route vs coverage, quarterback accuracy and decisions, run blocking vs the front, tackling, ball security.
import type { GameState, Game, GameBox, Player, Pos, SeasonStatLine, TeamGameStats, DriveSummary, CoachTendencies, Coach } from '../types';
import { rand, randNorm } from '../rng';
import { SCHEME, DEFAULT_TEND } from '../schemes';
import { calcOvr, schemeOvr, setOvrWeights, ovrWeights } from '../ratings';
import { starters, olSlotPenalty, OL_SLOTS, rPassBlock, rRunBlock, rPassRush, rRunDef, rMan, rZone, rRoute, type Front } from '../depth';
import { rollInjury, injuryRisk } from './injuries';

/** Team box-score line. Extends TeamGameStats with a few extra counters (see field comments). */
export interface SimTeamStats extends TeamGameStats {
  passAtt: number; passCmp: number; rushAtt: number;
  sackYds: number;      // yards lost on sacks taken by this team's offence (passYds is net of these)
  sacksTaken: number;   // sacks allowed by this team's offence (`sacks` = sacks made by this team's defence)
  intThrown: number; fumLost: number; fgm: number; fga: number; tds: number;
}
export interface SimOptions { keepPbp?: boolean }

// ------------------------------------------------------------------ tuning constants
const HFA = 0.9;             // home edge in rating points applied to every matchup (about 1.8 points a game)
const PACE_ADJ = 3.5;        // seconds added to the play-caller's pace for a normal running-clock snap
const PASS_ADJ = -0.05;      // shift on neutral pass rate
const CMP_BASE = [0.812, 0.717, 0.567, 0.362];   // behind line, short, medium, deep
const INT_BASE = [0.012, 0.05, 0.085, 0.1];     // P(interception | incompletion)
const YAC_MEAN = [8.6, 4.5, 3.9, 5.0];
const RUN_BASE = 3.68;       // mean line yards before second-level gains
const SACK_GIVEN_PRESSURE = 0.225;
const EDGE_PRESSURE = 0.092, DT_PRESSURE = 0.05, BLITZ_PRESSURE = 0.075;
const INJ_PER_PLAY = 0.0122;
const FORM_SD = 1.75;         // per-game unit form in rating points (any given Sunday)
const QB_BASE = 80;

interface SP {
  id: string; p: Player; pos: Pos; nm: string; line: SeasonStatLine | null; dur: number;
  pb: number; rbk: number; pr: number; rd: number; man: number; zone: number; route: number; hands: number; deep: number; yac: number; tck: number; bsk: number; spd: number; q: number;
  // quarterback and ball-carrier numbers
  accS: number; accM: number; accD: number; dec: number; pkt: number; mob: number; run: number;
  vis: number; elu: number; pwr: number; bsec: number;
}
interface TC {
  id: string; home: boolean; front: Front; tO: CoachTendencies; tD: CoachTendencies; offB: number; defB: number; penMult: number; fourth: number; gap: number;
  qb: SP[]; rb: SP[]; fb: SP[]; wr: SP[]; te: SP[]; ol: SP[]; olBench: SP[]; edge: SP[]; dt: SP[]; lb: SP[]; cb: SP[]; s: SP[];
  k: SP; p: SP; kr: SP; pr: SP; st: SP[];
  score: number; to: number; stats: SimTeamStats; qtr: number[]; zoneAvg: number; rbShare: number;
}
interface G {
  st: GameState; box: GameBox; home: TC; away: TC; off: TC; def: TC; playoff: boolean;
  q: number; clock: number; ball: number; down: number; togo: number; over: boolean;
  kick: TC | null; kickSafety: boolean; openRecv: TC;
  otPhase: number; otFirst: TC | null;
  pbp: string[] | null; drives: DriveSummary[]; scoring: string[];
  drv: { team: string; q: number; start: number; plays: number; yds: number } | null; tempo: number;
  hurry: boolean; milk: boolean; edge: number;
  // on-field scratch arrays
  rc: SP[]; rk: number[]; cv: SP[]; onO: SP[]; onD: SP[]; nD: number; dE: SP[]; dT: SP[]; nT: number; dL: SP[]; nL: number; dC: SP[]; nC: number;
  rbOn: SP; blitz: boolean; man: boolean;
}

const at = (a: Record<string, number>, k: string, dflt = 50) => a[k] ?? dflt;

function mkSP(p: Player, fit: number): SP {
  const a = p.attrs, pos = p.pos;
  const spd = at(a, 'spd'), agi = at(a, 'agi');
  const hands = (a.hnd ?? a.rec ?? 50) + fit;
  const route = rRoute(a, pos) + fit;
  const yac = (a.yac ?? a.elu ?? 55) * 0.5 + spd * 0.3 + agi * 0.2 + fit;
  return {
    id: p.id, p, pos, nm: `${(p.first || p.name || '?')[0]}. ${p.last || p.name}`, line: null, dur: p.pers?.durability ?? 60,
    pb: rPassBlock(a) + fit, rbk: 0, pr: rPassRush(a, pos) + fit, rd: rRunDef(a, pos) + fit, man: rMan(a, pos) + fit, zone: rZone(a, pos) + fit,
    route, hands, deep: spd * 0.45 + (a.rte ?? a.rec ?? 50) * 0.25 + (a.cit ?? hands) * 0.3 + fit, yac,
    tck: at(a, 'tck', 55) + fit, bsk: (a.bsk ?? (a.cov ?? 55) - 8) + fit, spd, q: route * 0.6 + hands * 0.25 + yac * 0.15,
    accS: at(a, 'sac') + fit, accM: at(a, 'mac') + fit, accD: at(a, 'dac') * 0.75 + at(a, 'arm') * 0.25 + fit, dec: at(a, 'dec') * 0.8 + at(a, 'awr') * 0.2 + fit,
    pkt: at(a, 'pkt') + fit, mob: at(a, 'mob'), run: at(a, 'run'),
    vis: at(a, 'vis', 60) + fit, elu: (a.elu ?? agi - 10) * 0.6 + spd * 0.25 + agi * 0.15 + fit, pwr: (a.pwr ?? at(a, 'str')) + fit, bsec: a.bsec ?? 74,
  };
}

function tendFor(state: GameState, teamId: string, side: 'off' | 'def'): { t: CoachTendencies; caller: Coach | undefined; hc: Coach | undefined } {
  const team = state.teams[teamId]; const coaches = state.coaches || {};
  const hc = team.hc ? coaches[team.hc] : undefined;
  const co = side === 'off' ? (team.oc ? coaches[team.oc] : undefined) : (team.dc ? coaches[team.dc] : undefined);
  const hcCalls = hc && (side === 'off' ? hc.playCaller === 'offense' || hc.playCaller === 'yes' : hc.playCaller === 'defense');
  const caller = hcCalls ? hc : co || hc;
  const t: CoachTendencies = { ...DEFAULT_TEND };
  const merge = (src: Partial<CoachTendencies> | undefined) => { if (src) for (const k in src) { const v = (src as any)[k]; if (typeof v === 'number' && isFinite(v)) (t as any)[k] = v; } };
  merge(SCHEME[side === 'off' ? team.offScheme : team.defScheme]?.tend);
  merge(co?.tend); if (hcCalls) merge(hc!.tend);
  if (hc?.tend) { if (typeof hc.tend.fourthDown === 'number') t.fourthDown = hc.tend.fourthDown; if (side === 'off' && typeof hc.tend.pace === 'number' && !co?.tend?.pace) t.pace = hc.tend.pace; }
  return { t, caller, hc };
}

const emptyStats = (): SimTeamStats => ({ pts: 0, plays: 0, yds: 0, passYds: 0, rushYds: 0, firstDowns: 0, to: 0, sacks: 0, pen: 0, penYds: 0, top: 0, thirdAtt: 0, thirdConv: 0, fourthAtt: 0, fourthConv: 0, punts: 0,
  passAtt: 0, passCmp: 0, rushAtt: 0, sackYds: 0, sacksTaken: 0, intThrown: 0, fumLost: 0, fgm: 0, fga: 0, tds: 0 });

function mkTeam(state: GameState, teamId: string, home: boolean): TC {
  const team = state.teams[teamId]; const lu = starters(state, teamId);
  const cache: Record<string, SP> = {};
  const sp = (p: Player): SP => cache[p.id] || (cache[p.id] = mkSP(p, (schemeOvr(p, team) - calcOvr(p.attrs, p.pos)) * 0.5));
  const o = tendFor(state, teamId, 'off'), d = tendFor(state, teamId, 'def');
  const rt = (c: Coach | undefined, k: string) => { const v = c?.ratings?.[k]; return typeof v === 'number' ? (v - 70) / 30 : 0; };
  const hc = o.hc;
  const oc = team.oc ? state.coaches?.[team.oc] : undefined, dc = team.dc ? state.coaches?.[team.dc] : undefined;
  const form = () => randNorm(state, 0, FORM_SD);
  const offB = form() + (oc ? rt(oc, 'playCalling') * 0.3 + rt(oc, 'scheme') * 0.2 : rt(hc, 'offense') * 0.3) + rt(hc, 'gameMgmt') * 0.12 + (hc && o.caller === hc ? rt(hc, 'offense') * 0.2 : 0);
  const defB = form() + (dc ? rt(dc, 'playCalling') * 0.3 + rt(dc, 'scheme') * 0.2 : rt(hc, 'defense') * 0.3) + rt(hc, 'gameMgmt') * 0.12 + (hc && d.caller === hc ? rt(hc, 'defense') * 0.2 : 0);
  const gap = o.t.runGap;
  const t: TC = {
    id: teamId, home, front: lu.front, tO: o.t, tD: d.t, offB, defB, penMult: 1 - rt(hc, 'discipline') * 0.12, fourth: Math.max(0, Math.min(1, o.t.fourthDown + rt(hc, 'gameMgmt') * 0.05)), gap,
    qb: lu.QB.map(sp), rb: lu.RB.map(sp), fb: lu.FB.map(sp), wr: lu.WR.map(sp), te: lu.TE.map(sp), ol: [], olBench: lu.olBench.map(sp),
    edge: lu.EDGE.map(sp), dt: lu.DT.map(sp), lb: lu.LB.map(sp), cb: lu.CB.map(sp), s: lu.S.map(sp),
    k: sp(lu.K), p: sp(lu.P), kr: sp(lu.KR), pr: sp(lu.PR), st: [],
    score: 0, to: 3, stats: emptyStats(), qtr: [0, 0, 0, 0], zoneAvg: 80, rbShare: 0.62,
  };
  lu.OL.forEach((p, i) => {
    const pen = olSlotPenalty(p, OL_SLOTS[i]); const f = (schemeOvr(p, team) - calcOvr(p.attrs, p.pos)) * 0.5 - pen;
    const s = cache[p.id] = mkSP(p, f); s.rbk = rRunBlock(p.attrs, gap) + f; t.ol.push(s);
  });
  for (const s of t.olBench) s.rbk = rRunBlock(s.p.attrs, gap) - 2;
  for (const s of [...t.te, ...t.fb, ...t.wr]) s.rbk = (s.p.attrs.rbk ?? s.p.attrs.blk ?? 55);
  // kick-coverage unit: reserves
  t.st = [...t.lb.slice(2), ...t.s.slice(2), ...t.cb.slice(3), ...t.wr.slice(4), ...t.te.slice(2), ...t.rb.slice(2), ...t.edge.slice(3)];
  if (t.st.length < 3) t.st = [...t.lb, ...t.s];
  refresh(t);
  return t;
}
/** Recomputes cached unit numbers after the lineup changes. */
function refresh(t: TC) {
  const dbs = [...t.cb.slice(0, 3), ...t.s.slice(0, 2)];
  t.zoneAvg = dbs.reduce((s, x) => s + x.zone, 0) / dbs.length;
  const r1 = t.rb[0], r2 = t.rb[1];
  t.rbShare = r2 ? Math.max(0.46, Math.min(0.64, 0.55 + (r1.p.ovr - r2.p.ovr) * 0.008)) : 1;
}

function ln(g: G, s: SP): SeasonStatLine { return s.line || (s.line = g.box.players[s.id] = { g: 1, snaps: 0 }); }
function inc(g: G, s: SP, k: string, n = 1) { const l = s.line || ln(g, s); l[k] = (l[k] || 0) + n; }

const ORD = ['', '1st', '2nd', '3rd', '4th'];
const spotOf = (ball: number, off: TC, def: TC) => (ball === 50 ? '50' : ball < 50 ? `${off.id} ${ball}` : `${def.id} ${100 - ball}`);
const clk = (c: number) => { const s = Math.max(0, Math.ceil(c)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const qName = (q: number) => (q <= 4 ? `Q${q}` : q === 5 ? 'OT' : `${q - 4}OT`);
const yds = (n: number) => (n === 0 ? 'no gain' : n < 0 ? `a loss of ${-n} yard${n === -1 ? '' : 's'}` : `${n} yard${n === 1 ? '' : 's'}`);
const DIRS = ['left', 'middle', 'right'];
/** Text-only variety that does not consume the RNG (so play-by-play on/off gives the same game). */
const tx = (g: G, n: number) => (g.ball * 7 + Math.floor(g.clock) * 3 + g.down) % n;
function sitText(g: G): string { const tg = 100 - g.ball; return `${ORD[g.down]} & ${g.togo >= tg ? 'Goal' : g.togo} at ${spotOf(g.ball, g.off, g.def)} — `; }

// ------------------------------------------------------------------ clock, drives, possession
function tick(g: G, playSec: number, runoff: number) {
  const before = g.clock; let c = before - playSec;
  if (c <= 0) c = 0;
  else {
    const warn = (g.q === 2 || g.q === 4) && before > 120;
    if (warn && c <= 120) runoff = 0;
    if (runoff > 0) {
      let c2 = c - runoff;
      if (warn && c2 < 120) c2 = 120;
      if (c2 < 1) c2 = g.hurry && c >= 12 ? 1 : 0;
      c = c2;
    }
  }
  g.clock = c; g.off.stats.top += before - c;
}
function runoff(g: G): number {
  const o = g.off, d = g.def, c = g.clock;
  if (g.hurry) {
    if (o.to > 0 && c <= 105 && c > 6 && (g.q !== 2 || g.ball >= 30)) { o.to--; if (g.pbp) g.pbp.push(`Timeout ${o.id} (${clk(c - 6)})`); return 0; }
    return 12 + rand(g.st) * 6;
  }
  if (g.milk) {
    if (d.to > 0 && c <= 200 && o.score - d.score <= 16) { d.to--; if (g.pbp) g.pbp.push(`Timeout ${d.id}`); return 0; }
    return 39;
  }
  return g.tempo + rand(g.st) * 9 - 3;
}
function startDrive(g: G) {
  g.drv = { team: g.off.id, q: g.q, start: g.ball, plays: 0, yds: 0 };
  g.tempo = g.off.tO.pace + PACE_ADJ - (rand(g.st) < g.off.tO.noHuddle ? 9 : 0);
  g.edge = g.off.offB - g.def.defB + (g.off.home ? HFA : -HFA);
}
function endDrive(g: G, result: string) {
  const d = g.drv; if (!d) return;
  g.drives.push({ team: d.team, q: d.q, start: d.start, plays: d.plays, yds: d.yds, result });
  if (g.pbp) g.pbp.push(`  Drive: ${d.team}, ${d.plays} play${d.plays === 1 ? '' : 's'}, ${d.yds} yards — ${result}`);
  g.drv = null;
}
/** Gives the ball to the other team at `ball` (measured from the new offence's own goal line). */
function changePoss(g: G, ball: number, result: string) {
  endDrive(g, result);
  const t = g.off; g.off = g.def; g.def = t;
  g.ball = Math.max(1, Math.min(99, Math.round(ball))); g.down = 1; g.togo = Math.min(10, 100 - g.ball);
  startDrive(g);
  if (g.otPhase) otAfterChange(g);
}
function otAfterChange(g: G) {
  if (g.otPhase === 1) g.otPhase = 2;
  else if (g.otPhase === 2) { if (g.home.score !== g.away.score) g.over = true; else g.otPhase = 3; }
}
function otAfterScore(g: G, scorer: TC) {
  if (g.otPhase === 1) { if (scorer !== g.otFirst) g.over = true; else g.otPhase = 2; }
  else if (g.otPhase === 2) { if (g.home.score !== g.away.score) g.over = true; else g.otPhase = 3; }
  else if (g.otPhase === 3) g.over = true;
}
function addPts(g: G, t: TC, n: number) { t.score += n; t.stats.pts += n; const i = Math.min(g.q, 5) - 1; t.qtr[i] = (t.qtr[i] || 0) + n; }
function scoreLine(g: G, t: TC, text: string) {
  const s = `${qName(g.q)} ${clk(g.clock)} — ${t.id}: ${text} — ${g.away.id} ${g.away.score}, ${g.home.id} ${g.home.score}`;
  g.scoring.push(s); if (g.pbp) g.pbp.push(`  SCORE: ${s}`);
}

// ------------------------------------------------------------------ kicking
function fgProb(k: SP, dist: number): number {
  const a = k.p.attrs; const eff = dist - (at(a, 'kac', 60) - 72) * 0.12 + (dist > 57 ? (dist - 57) * 0.6 : 0); const d50 = 60.1 + (at(a, 'kpw', 60) - 77) * 0.2;
  return 0.992 / (1 + Math.exp((eff - d50) / 6.3));
}
/** Touchdown by `t`: adds six, resolves the try and queues the kickoff. `desc` is the scoring-summary text without the try. */
function touchdown(g: G, t: TC, desc: string, byOffence: boolean) {
  const opp = t === g.home ? g.away : g.home; const st = g.st;
  addPts(g, t, 6); t.stats.tds++;
  const diff = t.score - opp.score;
  let two = false;
  if (g.otPhase >= 2 && diff === -2) two = true;
  else if (g.q >= 4 || (g.q === 3 && g.clock < 300)) two = diff === -2 || diff === -5 || diff === -10 || diff === 1 || diff === 5 || diff === 12 || (diff === -8 && g.q === 4 && g.clock < 420);
  else two = rand(st) < 0.015 + t.fourth * 0.03;
  let tryText: string;
  const walkOff = (g.q === 4 && g.clock <= 0 && diff > 0) || (g.otPhase >= 2 && diff > 0) || (g.otPhase === 1 && t !== g.otFirst);
  if (walkOff) tryText = 'no try';
  else if (two) {
    const e = (t.offB - opp.defB + (t.home ? HFA : -HFA)) * (byOffence ? 1 : 0.5);
    const good = rand(st) < 0.475 + e * 0.012 + (t.qb[0].accS - QB_BASE) * 0.002;
    if (good) addPts(g, t, 2);
    tryText = `two-point try ${good ? 'good' : 'failed'}`;
  } else {
    const k = t.k; const good = rand(st) < Math.max(0.86, Math.min(0.992, 0.948 + (at(k.p.attrs, 'kac', 60) - 72) * 0.0013));
    inc(g, k, 'xpa'); if (good) { inc(g, k, 'xpm'); addPts(g, t, 1); }
    tryText = `${k.nm} kick${good ? '' : ' failed'}`;
  }
  scoreLine(g, t, `${desc} (${tryText})`);
  endDrive(g, byOffence ? 'Touchdown' : 'Opponent touchdown');
  g.kick = t; g.kickSafety = false;
  if (g.otPhase) otAfterScore(g, t);
}
function safety(g: G) {
  const o = g.off, d = g.def;
  addPts(g, d, 2); scoreLine(g, d, 'Safety');
  endDrive(g, 'Safety'); g.kick = o; g.kickSafety = true;
  if (g.otPhase) otAfterScore(g, d);
}
function fieldGoal(g: G) {
  const o = g.off, d = g.def, k = o.k, st = g.st; const dist = 100 - g.ball + 17;
  const good = rand(st) < fgProb(k, dist);
  inc(g, k, 'fga'); o.stats.fga++;
  if (g.drv) g.drv.plays++;
  if (g.pbp) g.pbp.push(`${sitText(g)}${k.nm} ${dist}-yard field goal attempt is ${good ? 'GOOD' : 'NO GOOD'}`);
  tick(g, 4 + rand(st) * 2, 0);
  if (good) {
    inc(g, k, 'fgm'); o.stats.fgm++; const l = ln(g, k); if (dist > (l.fgLong || 0)) l.fgLong = dist;
    addPts(g, o, 3); scoreLine(g, o, `${k.nm} ${dist}-yard field goal`);
    endDrive(g, 'Field Goal'); g.kick = o; g.kickSafety = false;
    if (g.otPhase) otAfterScore(g, o);
  } else changePoss(g, Math.max(20, 100 - g.ball + 7), 'Missed FG');
}
function stTackle(g: G, cover: TC) { const u = cover.st; if (u.length) inc(g, u[Math.floor(rand(g.st) * u.length)], 'tkl'); }
function retSkill(s: SP) { return s.spd * 0.5 + s.elu * 0.5; }

function kickoff(g: G) {
  const kt = g.kick!, rt = kt === g.home ? g.away : g.home, st = g.st;
  const safetyKick = g.kickSafety; g.kick = null; g.kickSafety = false;
  g.off = rt; g.def = kt; g.down = 1; g.togo = 10; g.hurry = false; g.milk = false;
  const diff = kt.score - rt.score;
  // onside kick when trailing late
  if (!safetyKick && g.q === 4 && diff < 0 && (g.clock <= 150 || (diff <= -9 && g.clock <= 300))) {
    const rec = rand(st) < 0.09;
    if (g.pbp) g.pbp.push(`${kt.k.nm} onside kick — recovered by ${rec ? kt.id : rt.id}`);
    g.ball = 55; startDrive(g); tick(g, 3, 0);
    if (rec) changePoss(g, 46, 'Onside kick lost');
    return;
  }
  const kpw = at(kt.k.p.attrs, 'kpw', 60);
  if (!safetyKick && rand(st) < 0.4 + (kpw - 77) * 0.004) {
    g.ball = 30; if (g.pbp) g.pbp.push(`${kt.k.nm} kicks off — touchback, ${rt.id} ball at the ${rt.id} 30`);
    startDrive(g); return;
  }
  const ret = rt.kr; const catchAt = safetyKick ? 12 + Math.floor(rand(st) * 10) : Math.floor(rand(st) * 8);
  let y = Math.round(randNorm(st, 26.5 + (retSkill(ret) - 82) * 0.12, 6.5));
  if (rand(st) < 0.03) y += Math.round(-Math.log(Math.max(1e-9, rand(st))) * 28);
  if (y < 4) y = 4;
  inc(g, ret, 'kr');
  let end = catchAt + y;
  if (end >= 100) {
    y = 100 - catchAt; inc(g, ret, 'kryd', y); inc(g, ret, 'krtd');
    if (g.pbp) g.pbp.push(`${kt.k.nm} kicks off — ${ret.nm} returns it ${y} yards for a TOUCHDOWN`);
    g.ball = 99; g.drv = null; tick(g, 12, 0);
    touchdown(g, rt, `${ret.nm} ${y}-yard kickoff return`, false);
    return;
  }
  inc(g, ret, 'kryd', y); stTackle(g, kt);
  let txt = g.pbp ? `${kt.k.nm} kicks off — ${ret.nm} returns ${y} yards to the ${spotOf(end, rt, kt)}` : '';
  if (rand(st) < 0.07 * rt.penMult && end > 16) { const py = Math.min(10, end >> 1); end -= py; rt.stats.pen++; rt.stats.penYds += py; if (g.pbp) txt += `. PENALTY on ${rt.id}, holding, ${py} yards`; }
  g.ball = Math.max(1, end); g.togo = Math.min(10, 100 - g.ball);
  startDrive(g); tick(g, 5 + y * 0.12, 0);
  if (rand(st) < 0.006) { // fumbled return
    inc(g, ret, 'fum'); inc(g, ret, 'fuml'); rt.stats.to++; rt.stats.fumLost++;
    if (g.pbp) g.pbp.push(`${txt} — FUMBLE, recovered by ${kt.id}`);
    changePoss(g, 100 - g.ball, 'Fumble');
    return;
  }
  if (g.pbp) g.pbp.push(txt);
}

function punt(g: G) {
  const o = g.off, d = g.def, st = g.st, p = o.p; const a = p.p.attrs;
  const toGoal = 100 - g.ball;
  o.stats.punts++; inc(g, p, 'punts'); if (g.drv) g.drv.plays++;
  const pre = g.pbp ? sitText(g) : '';
  if (rand(st) < 0.006) { // blocked
    const spot = Math.max(1, g.ball - 9);
    if (g.pbp) g.pbp.push(`${pre}${p.nm} punt is BLOCKED, ${d.id} recovers at the ${spotOf(spot, o, d)}`);
    tick(g, 5, 0); changePoss(g, 100 - spot, 'Blocked punt'); return;
  }
  const ppw = at(a, 'ppw', 60), pac = at(a, 'pac', 60);
  let gross = Math.round(randNorm(st, 46.3 + (ppw - 72) * 0.2, 5.2));
  let pooch = false;
  if (gross > toGoal - 9) { pooch = true; gross = Math.round(toGoal - 3 - rand(st) * 15 * (1.35 - pac / 100)); if (rand(st) < 0.2 - (pac - 72) * 0.004) gross = toGoal; }
  if (gross < 12) gross = 12;
  if (gross >= toGoal) {
    inc(g, p, 'puntyd', toGoal);
    if (g.pbp) g.pbp.push(`${pre}${p.nm} punts ${toGoal} yards into the end zone — touchback`);
    tick(g, 5, 0); changePoss(g, 20, 'Punt'); return;
  }
  inc(g, p, 'puntyd', gross);
  const land = g.ball + gross; let nb = 100 - land; // receiving team's field position
  const r = rand(st); let txt = '';
  const pFair = pooch ? 0.5 : 0.36, pDown = pFair + (pooch ? 0.3 : 0.2);
  if (r < pFair) { if (g.pbp) txt = `fair catch by ${d.pr.nm} at the ${spotOf(nb, d, o)}`; }
  else if (r < pDown) { if (g.pbp) txt = `downed at the ${spotOf(nb, d, o)}`; }
  else {
    const ret = d.pr; let y = Math.round(-Math.log(Math.max(1e-9, rand(st))) * 9.2 * Math.exp((retSkill(ret) - 82) * 0.012) - 1.5);
    if (rand(st) < 0.02) y += Math.round(-Math.log(Math.max(1e-9, rand(st))) * 30);
    if (y < -3) y = -3;
    inc(g, ret, 'pr');
    if (nb + y >= 100) {
      y = 100 - nb; inc(g, ret, 'pryd', y); inc(g, ret, 'prtd');
      if (g.pbp) g.pbp.push(`${pre}${p.nm} punts ${gross} yards — ${ret.nm} returns it ${y} yards for a TOUCHDOWN`);
      tick(g, 13, 0); endDrive(g, 'Punt');
      touchdown(g, d, `${ret.nm} ${y}-yard punt return`, false); return;
    }
    inc(g, ret, 'pryd', y); nb += y; stTackle(g, o);
    if (g.pbp) txt = `${ret.nm} returns ${y} yards to the ${spotOf(Math.max(1, nb), d, o)}`;
    if (rand(st) < 0.1 * d.penMult && nb > 16) { const py = Math.min(10, nb >> 1); nb -= py; d.stats.pen++; d.stats.penYds += py; if (g.pbp) txt += `. PENALTY on ${d.id}, illegal block in the back, ${py} yards`; }
    if (rand(st) < 0.012) { // muffed / fumbled
      inc(g, ret, 'fum'); inc(g, ret, 'fuml'); d.stats.to++; d.stats.fumLost++;
      if (g.pbp) g.pbp.push(`${pre}${p.nm} punts ${gross} yards — ${ret.nm} FUMBLES, ${o.id} recovers`);
      tick(g, 8, 0);
      // kicking team keeps the ball: fresh set of downs
      endDrive(g, 'Punt'); g.ball = Math.max(1, Math.min(99, 100 - nb)); g.down = 1; g.togo = Math.min(10, 100 - g.ball); startDrive(g);
      return;
    }
  }
  if (g.pbp) g.pbp.push(`${pre}${p.nm} punts ${gross} yards, ${txt}`);
  tick(g, 6 + rand(st) * 4, 0);
  changePoss(g, nb, 'Punt');
}

// ------------------------------------------------------------------ personnel
function rot2(g: G, u: SP[], out: SP[], thr: number[]) {
  const n = u.length; const r = rand(g.st);
  if (n < 3 || r < thr[0]) { out[0] = u[0]; out[1] = u[1]; }
  else if (r < thr[1]) { out[0] = u[0]; out[1] = u[2]; }
  else if (r < thr[2]) { out[0] = u[2]; out[1] = u[1]; }
  else if (n > 3) { out[0] = u[2]; out[1] = u[3]; }
  else { out[0] = u[0]; out[1] = u[1]; }
}
const EDGE_ROT = [0.62, 0.77, 0.9], DT_ROT = [0.5, 0.68, 0.86];

function lineUp(g: G, passDown: boolean) {
  const o = g.off, d = g.def, st = g.st; const rc = g.rc, rk = g.rk, cv = g.cv;
  const r = rand(st); const p11 = passDown || g.hurry ? 0.82 : 0.6;
  let pers = 0; // 0 = 11, 1 = 12, 2 = 21, 3 = 10
  if (r < p11) pers = 0; else if (r < p11 + 0.06 && o.wr.length >= 4) pers = 3; else if (r > 0.9 && o.fb.length) pers = 2; else if (o.te.length >= 2) pers = 1;
  // running back: lead back by share, with the best receiving back preferred on passing downs
  const rbs = o.rb; let rb = rbs[0];
  if (rbs.length > 1) {
    const x = rand(st);
    if (passDown && rbs.length > 1 && x < 0.45) { rb = rbs[0]; for (let i = 1; i < Math.min(3, rbs.length); i++) if (rbs[i].hands > rb.hands + 1) rb = rbs[i]; }
    else if (x >= o.rbShare) rb = rbs.length > 2 && rand(st) < 0.24 ? rbs[2] : rbs[1];
  }
  g.rbOn = rb;
  rc[0] = o.wr[0]; rk[0] = 0; rc[1] = o.wr[1]; rk[1] = 0;
  if (pers === 0 || pers === 3) { rc[2] = o.wr.length >= 4 && rand(st) < 0.1 ? o.wr[3] : o.wr[2]; rk[2] = 0; }
  else if (pers === 1) { rc[2] = o.te[1]; rk[2] = 1; } else { rc[2] = o.fb[0]; rk[2] = 3; }
  if (pers === 3) { rc[3] = rc[2] === o.wr[3] ? o.wr[2] : o.wr[3]; rk[3] = 0; } else { rc[3] = o.te[0]; rk[3] = 1; }
  rc[4] = rb; rk[4] = 2;
  const onO = g.onO; onO[0] = o.qb[0];
  for (let i = 0; i < 5; i++) { onO[1 + i] = o.ol[i]; onO[6 + i] = rc[i]; }
  // defence
  const nickel = pers === 0 || pers === 3;
  rot2(g, d.edge, g.dE, EDGE_ROT); rot2(g, d.dt, g.dT, DT_ROT);
  g.nT = 2;
  if (!nickel && d.front === '3-4' && d.dt.length >= 3) { g.dT[2] = d.dt[0] !== g.dT[0] && d.dt[0] !== g.dT[1] ? d.dt[0] : d.dt[1] !== g.dT[0] && d.dt[1] !== g.dT[1] ? d.dt[1] : d.dt[2] !== g.dT[0] && d.dt[2] !== g.dT[1] ? d.dt[2] : d.dt[3] || d.dt[0]; g.nT = 3; }
  const lb = d.lb, cb = d.cb, s = d.s;
  const dime = pers === 3 && cb.length >= 4;
  g.dL[0] = lb[0]; g.nL = 1;
  if (!dime) { g.dL[1] = lb[1]; g.nL = 2; if (!nickel && g.nT === 2 && lb.length >= 3) { g.dL[2] = lb[2]; g.nL = 3; } }
  g.dC[0] = cb[0]; g.dC[1] = cb[1]; g.nC = 2;
  if (nickel || (g.nL + g.nT < 5)) { g.dC[2] = cb[2]; g.nC = 3; if (dime) { g.dC[3] = cb[3]; g.nC = 4; } }
  const swap = rand(st) < 0.45;
  cv[0] = swap ? cb[1] : cb[0]; cv[1] = swap ? cb[0] : cb[1];
  cv[2] = g.nC >= 3 ? cb[2] : pers === 1 ? (g.nL >= 3 ? lb[2] : s[1]) : g.dL[g.nL - 1];
  cv[3] = pers === 3 ? (dime ? cb[3] : s[1]) : rand(st) < 0.5 ? s[1] : lb[0];
  cv[4] = g.nL >= 2 ? lb[1] : lb[0];
  const onD = g.onD; let n = 0;
  onD[n++] = g.dE[0]; onD[n++] = g.dE[1];
  for (let i = 0; i < g.nT; i++) onD[n++] = g.dT[i];
  for (let i = 0; i < g.nL; i++) onD[n++] = g.dL[i];
  for (let i = 0; i < g.nC; i++) onD[n++] = g.dC[i];
  onD[n++] = s[0]; onD[n++] = s[1];
  g.nD = n;
  for (let i = 0; i < 11; i++) { const x = onO[i]; (x.line || ln(g, x)).snaps++; }
  for (let i = 0; i < n; i++) { const x = onD[i]; (x.line || ln(g, x)).snaps++; }
}

/** Picks the tackler: zone 0 = at the line, 1 = second level, 2 = downfield. */
function tackler(g: G, zone: number): SP {
  const st = g.st, r = rand(st); let a: SP, b: SP;
  const pk = (arr: SP[], n: number) => arr[Math.floor(rand(st) * n)];
  const grp = (x: number): SP => {
    if (zone === 0) return x < 0.3 ? pk(g.dT, g.nT) : x < 0.52 ? pk(g.dE, 2) : x < 0.92 ? pk(g.dL, g.nL) : pk(g.def.s, 2);
    if (zone === 1) return x < 0.12 ? pk(g.dT, g.nT) : x < 0.24 ? pk(g.dE, 2) : x < 0.62 ? pk(g.dL, g.nL) : x < 0.86 ? pk(g.def.s, 2) : pk(g.dC, g.nC);
    return x < 0.22 ? pk(g.dL, g.nL) : x < 0.65 ? pk(g.def.s, 2) : pk(g.dC, g.nC);
  };
  a = grp(r); b = grp(rand(st));
  return a.tck >= b.tck ? (rand(st) < 0.62 ? a : b) : (rand(st) < 0.62 ? b : a);
}
function creditTackle(g: G, t: SP, zone: number, loss: boolean) {
  inc(g, t, 'tkl'); if (loss) inc(g, t, 'tfl');
  if (rand(g.st) < 0.27) { const t2 = tackler(g, zone); if (t2 !== t) inc(g, t2, 'tkl'); }
}

// ------------------------------------------------------------------ penalties
/** Applies a penalty. Returns the yards walked off. */
function penalty(g: G, onOff: boolean, yards: number, name: string, autoFirst: boolean, note = ' — No Play'): number {
  const t = onOff ? g.off : g.def; let y: number;
  const from = g.pbp ? spotOf(g.ball, g.off, g.def) : '';
  if (onOff) { y = Math.min(yards, g.ball >> 1); if (y < 1) y = g.ball > 1 ? 1 : 0; g.ball -= y; g.togo += y; }
  else {
    const tg = 100 - g.ball; y = Math.min(yards, Math.max(1, tg >> 1)); if (y >= tg) y = tg - 1; if (y < 0) y = 0;
    g.ball += y;
    if (autoFirst || y >= g.togo) { g.down = 1; g.togo = Math.min(10, 100 - g.ball); g.off.stats.firstDowns++; } else g.togo -= y;
  }
  t.stats.pen++; t.stats.penYds += y;
  if (g.pbp) g.pbp.push(`PENALTY on ${t.id}, ${name}, ${y} yards, enforced at ${from}${note}`);
  return y;
}

/** Live-ball foul by the offence that wipes out the play (holding and friends). */
function offFoul(g: G, pass: boolean) {
  const r = rand(g.st);
  if (r < 0.62) penalty(g, true, 10, 'offensive holding', false);
  else if (r < 0.72) penalty(g, true, 10, 'illegal use of hands', false);
  else if (r < 0.86) penalty(g, true, 5, 'illegal formation', false);
  else penalty(g, true, 5, pass ? 'ineligible man downfield' : 'illegal shift', false);
}

// ------------------------------------------------------------------ play results
/** Common bookkeeping after a scrimmage play that ended without a turnover. */
function finish(g: G, y: number, td: boolean, playSec: number, clockRuns: boolean, tdDesc: string, extra15: boolean) {
  const o = g.off; const drv = g.drv!;
  drv.plays++; drv.yds += y;
  const down = g.down, conv = td || y >= g.togo;
  if (down === 3) { o.stats.thirdAtt++; if (conv) o.stats.thirdConv++; } else if (down === 4) { o.stats.fourthAtt++; if (conv) o.stats.fourthConv++; }
  if (td) { o.stats.firstDowns++; tick(g, playSec, 0); touchdown(g, o, tdDesc, true); return; }
  const nb = g.ball + y;
  if (nb <= 0) { tick(g, playSec, 0); safety(g); return; }
  g.ball = nb;
  if (conv) { o.stats.firstDowns++; g.down = 1; g.togo = Math.min(10, 100 - nb); }
  else if (down === 4) { tick(g, playSec, 0); changePoss(g, 100 - nb, 'Downs'); return; }
  else { g.down = down + 1; g.togo -= y; }
  if (extra15) { penalty(g, false, 15, rand(g.st) < 0.5 ? 'unnecessary roughness' : 'face mask', true, ''); clockRuns = false; }
  tick(g, playSec, clockRuns ? runoff(g) : 0);
}

/** Lost fumble: the defence takes over at the spot (with an occasional return). */
function fumbleLost(g: G, spot: number, carrier: SP, forcedBy: SP | null, playSec: number, text: string) {
  const o = g.off, d = g.def, st = g.st;
  inc(g, carrier, 'fuml'); o.stats.to++; o.stats.fumLost++;
  if (forcedBy) inc(g, forcedBy, 'ff');
  const rec = g.onD[Math.floor(rand(st) * g.nD)]; inc(g, rec, 'fr');
  spot = Math.max(1, Math.min(99, spot));
  let ret = rand(st) < 0.25 ? Math.round(-Math.log(Math.max(1e-9, rand(st))) * 12) : 0;
  const nb = 100 - spot + ret;
  g.drv!.plays++;
  if (g.down === 3) o.stats.thirdAtt++; else if (g.down === 4) o.stats.fourthAtt++;
  tick(g, playSec + 3, 0);
  if (nb >= 100) {
    if (g.pbp) g.pbp.push(`${text} — FUMBLE, recovered by ${rec.nm} and returned for a TOUCHDOWN`);
    inc(g, rec, 'dtd'); endDrive(g, 'Fumble');
    touchdown(g, d, `${rec.nm} ${spot}-yard fumble return`, false); return;
  }
  if (g.pbp) g.pbp.push(`${text} — FUMBLE, recovered by ${d.id} (${rec.nm}) at the ${spotOf(nb, d, o)}`);
  changePoss(g, nb, 'Fumble');
}

function kneel(g: G) {
  const o = g.off, d = g.def, qb = o.qb[0];
  inc(g, qb, 'car'); inc(g, qb, 'ryd', -1); o.stats.rushAtt++; o.stats.rushYds--; o.stats.yds--; o.stats.plays++;
  if (g.pbp) g.pbp.push(`${sitText(g)}${qb.nm} kneels`);
  g.drv!.plays++; g.drv!.yds--;
  if (g.ball > 1) g.ball--;
  g.togo++; g.down++;
  let ro = 40;
  if (d.to > 0 && g.q >= 4) { d.to--; ro = 0; }
  const h = g.hurry; g.hurry = false; tick(g, 2, ro); g.hurry = h;
}

function runPlay(g: G, qbSneak: boolean) {
  const o = g.off, d = g.def, st = g.st; const toGoal = 100 - g.ball;
  const hold = rand(st) < 0.027 * o.penMult;
  if (hold) { offFoul(g, false); return; }
  const qb = o.qb[0];
  let car = g.rbOn, isQB = false;
  const short = g.togo <= 2;
  if (qbSneak) { car = qb; isQB = true; }
  else { const pq = (qb.run - 82) * 0.012; if (pq > 0 && rand(st) < Math.min(0.2, pq)) { car = qb; isQB = true; } else if (g.rk[2] === 3 && short && rand(st) < 0.12) car = g.rc[2]; }
  // blocking vs the front
  const ol = o.ol; const blk = (ol[0].rbk + ol[1].rbk + ol[2].rbk + ol[3].rbk + ol[4].rbk) * 0.166 + g.rc[3].rbk * 0.1 + g.rc[2].rbk * 0.07;
  let dtR = 0; for (let i = 0; i < g.nT; i++) dtR += g.dT[i].rd; dtR /= g.nT;
  let lbR = 0; for (let i = 0; i < g.nL; i++) lbR += g.dL[i].rd; lbR /= g.nL;
  const front = dtR * 0.36 + (g.dE[0].rd + g.dE[1].rd) * 0.11 + lbR * 0.32 + d.s[1].rd * 0.1;
  const box = g.nT + g.nL - 4; // 0 nickel, 1 base
  const diff = blk - front + g.edge;
  let y: number; let big = false;
  if (qbSneak) y = rand(st) < 0.8 + (blk - front) * 0.01 ? 1 + (rand(st) < 0.25 ? 1 : 0) : 0;
  else {
    let mean = RUN_BASE + diff * 0.075 + (car.vis - 79) * 0.025 - box * 0.25 + (d.tD.twoHigh - 0.45) * 0.5 + (d.tD.lightBox - 0.4) * 0.3;
    if (isQB) mean += 1.3 + (car.run - 86) * 0.05;
    if (short) mean += -0.5 + (car.pwr - 78) * 0.02;
    if (toGoal <= 5) mean -= 0.3;
    y = Math.round(randNorm(st, mean, 2.5));
    if (y >= 3) {
      const tck = (lbR * 0 + g.dL[0].tck * 0.5 + d.s[0].tck * 0.25 + d.s[1].tck * 0.25);
      if (rand(st) < 0.21 * Math.exp((car.elu * 0.75 + car.pwr * 0.25 - tck + g.edge) * 0.014)) {
        y += 2 + Math.round(-Math.log(Math.max(1e-9, rand(st))) * 5.2);
        if (rand(st) < 0.16 * Math.exp((car.spd - 86) * 0.035)) { y += Math.round(-Math.log(Math.max(1e-9, rand(st))) * 17); big = true; }
      }
    }
    if (y < -6) y = -6;
  }
  let td = false; if (y >= toGoal) { y = toGoal; td = true; }
  inc(g, car, 'car'); inc(g, car, 'ryd', y); o.stats.rushAtt++; o.stats.rushYds += y; o.stats.yds += y; o.stats.plays++;
  const zone = y <= 1 ? 0 : y <= 8 ? 1 : 2; const tk = tackler(g, zone);
  let txt = '';
  if (g.pbp) txt = `${sitText(g)}${car.nm} ${qbSneak ? 'sneaks up the middle' : isQB ? `keeps it ${DIRS[tx(g, 3)]}` : `runs ${['left end', 'left tackle', 'left guard', 'up the middle', 'right guard', 'right tackle', 'right end'][tx(g, 7)]}`} for ${yds(y)}`;
  const playSec = 4 + Math.min(10, Math.abs(y) * 0.2) + rand(st) * 2;
  if (td) {
    inc(g, car, 'rtd'); if (g.pbp) g.pbp.push(`${txt}, TOUCHDOWN`);
    finish(g, y, true, playSec, false, `${car.nm} ${y}-yard run`, false); return;
  }
  // fumble
  if (rand(st) < 0.0135 * Math.exp(-(car.bsec - 78) * 0.035) * (isQB ? 1.3 : 1)) {
    inc(g, car, 'fum');
    if (rand(st) < 0.47) {
      o.stats.plays += 0; inc(g, tk, 'tkl');
      fumbleLost(g, g.ball + y, car, tk, playSec, txt); return;
    }
    if (g.pbp) txt += ' (fumbles, recovers)';
  }
  creditTackle(g, tk, zone, y < 0);
  if (g.pbp) g.pbp.push(`${txt} (tackle by ${tk.nm})`);
  const oob = !qbSneak && rand(st) < (big ? 0.25 : 0.07);
  const stops = oob && ((g.q === 2 && g.clock <= 120) || (g.q === 4 && g.clock <= 300));
  finish(g, y, false, playSec, !stops, '', rand(st) < 0.007 * d.penMult);
}

// target weight by receiver kind (WR, TE, RB, FB) and depth (behind line, short, medium, deep)
const DEPTH_MOD = [[0.4, 1, 1.2, 1.45], [0.3, 1.05, 0.95, 0.4], [3.2, 1.0, 0.1, 0.02], [0.5, 0.8, 0.04, 0]];
const ROLE_W = [0.86, 0.78, 0.62, 0.72, 0.52];
const ROLE_W_ALT = [0, 0.33, 0.52, 0.14]; // slot 2 by kind when not a wide receiver (TE2, -, FB)
const PRESS_T = [0.45, 0.86, 1.12, 1.36];

function passPlay(g: G, heave: boolean) {
  const o = g.off, d = g.def, st = g.st, qb = o.qb[0]; const toGoal = 100 - g.ball;
  const tO = o.tO, tD = d.tD; const edge = g.edge;
  // pre-resolution penalties
  const pr = rand(st);
  if (pr < 0.027 * o.penMult) { offFoul(g, true); return; }
  if (pr > 0.99 - (d.penMult - 1) * 0.005) { penalty(g, false, 5, pr > 0.9955 ? 'illegal contact' : 'defensive holding', true); return; }
  const longTogo = g.togo >= 8;
  // depth of target
  let depth: number;
  if (heave) depth = 3;
  else {
    let pB = tO.screen + 0.1, pD = tO.deepRate + (g.hurry ? 0.03 : 0) + (g.down === 2 && g.togo <= 3 ? 0.04 : 0), pM = 0.22 + (longTogo ? 0.07 : 0) + (g.hurry ? 0.04 : 0);
    if (g.down >= 3 && g.togo >= 5) pB *= 0.7;
    if (toGoal < 20) pD = 0; if (toGoal < 10) pM *= 0.5;
    const r = rand(st);
    depth = r < pB ? 0 : r < pB + pD ? 3 : r < pB + pD + pM ? 2 : 1;
  }
  const pa = !g.hurry && g.down <= 2 && depth > 0 && rand(st) < tO.playAction;
  const blitz = rand(st) < tD.blitz + (g.down === 3 && g.togo >= 6 ? 0.06 : 0);
  const man = rand(st) < tD.manCov + (blitz ? 0.2 : 0);
  // ---- protection: each rusher against his blocker
  const ol = o.ol; const flip = rand(st) < 0.5;
  const e0 = g.dE[0], e1 = g.dE[1], t0 = g.dT[0], t1 = g.dT[1];
  const bE0 = flip ? ol[0] : ol[4], bE1 = flip ? ol[4] : ol[0], bT0 = flip ? ol[1] : ol[3], bT1 = flip ? ol[3] : ol[1];
  const cH = ol[2].pb * 0.3;
  const w0 = EDGE_PRESSURE * Math.exp((e0.pr - bE0.pb - edge) * 0.038), w1 = EDGE_PRESSURE * Math.exp((e1.pr - bE1.pb - edge) * 0.038);
  const w2 = DT_PRESSURE * Math.exp((t0.pr - bT0.pb * 0.7 - cH - edge) * 0.038), w3 = DT_PRESSURE * Math.exp((t1.pr - bT1.pb * 0.7 - cH - edge) * 0.038);
  let w4 = 0; let blitzer: SP | null = null;
  if (blitz) { blitzer = rand(st) < 0.75 ? g.dL[Math.floor(rand(st) * g.nL)] : d.s[1]; w4 = BLITZ_PRESSURE * Math.exp((blitzer.pr - g.rbOn.pb - edge) * 0.03); }
  const pPress = (w0 + w1 + w2 + w3 + w4) * PRESS_T[depth] * (pa ? 1.06 : 1) * Math.exp(-(qb.pkt - 81) * 0.006) * (heave ? 0.6 : 1);
  let pressured = false, rusher: SP | null = null, beaten: SP | null = null;
  const pre = g.pbp ? sitText(g) : '';
  if (rand(st) < pPress) {
    pressured = true;
    let x = rand(st) * (w0 + w1 + w2 + w3 + w4);
    if ((x -= w0) < 0) { rusher = e0; beaten = bE0; } else if ((x -= w1) < 0) { rusher = e1; beaten = bE1; } else if ((x -= w2) < 0) { rusher = t0; beaten = bT0; } else if ((x -= w3) < 0) { rusher = t1; beaten = bT1; } else { rusher = blitzer || e0; beaten = null; }
    if (beaten && rand(st) < 0.6) inc(g, beaten, 'pressuresAllowed'); else beaten = null;
    const pSack = SACK_GIVEN_PRESSURE * Math.exp(-((qb.pkt + qb.mob) * 0.5 - 82) * 0.014) * (depth === 0 ? 0.6 : 1);
    const x2 = rand(st);
    if (x2 < pSack) { // ---- sack
      let loss = 3 + Math.floor(rand(st) * 7); if (rand(st) < 0.1) loss += 4;
      inc(g, rusher!, 'sacks'); inc(g, rusher!, 'qbh'); inc(g, rusher!, 'tkl'); inc(g, rusher!, 'tfl');
      if (beaten) inc(g, beaten, 'sacksAllowed');
      inc(g, qb, 'sk'); inc(g, qb, 'skyd', loss); d.stats.sacks++; o.stats.sacksTaken++; o.stats.sackYds += loss; o.stats.passYds -= loss; o.stats.yds -= loss; o.stats.plays++;
      const txt = g.pbp ? `${pre}${qb.nm} sacked by ${rusher!.nm} for ${yds(-loss)}` : '';
      if (rand(st) < 0.085) {
        inc(g, qb, 'fum');
        if (rand(st) < 0.5) { fumbleLost(g, g.ball - loss, qb, rusher, 5, txt); return; }
      }
      if (g.pbp) g.pbp.push(txt);
      finish(g, -loss, false, 5 + rand(st) * 2, true, '', false); return;
    }
    if (rand(st) < 0.36) inc(g, rusher!, 'qbh');
    const pScr = Math.max(0.02, Math.min(0.3, 0.09 + (qb.mob - 83) * 0.01));
    if (!heave && x2 < pSack + pScr) { scramble(g, pre); return; }
    if (!heave && x2 < pSack + pScr + 0.11 + (qb.dec - 80) * 0.002) { // throw-away
      inc(g, qb, 'att'); o.stats.passAtt++; o.stats.plays++;
      if (g.pbp) g.pbp.push(`${pre}${qb.nm} under pressure from ${rusher!.nm}, throws it away`);
      finish(g, 0, false, 5 + rand(st) * 2, false, '', false); return;
    }
    if (depth >= 2 && rand(st) < 0.35) depth = 1; // check down
  } else if (!heave && rand(st) < 0.006 + Math.max(0, (qb.mob - 88) * 0.0015)) { scramble(g, pre); return; }

  // ---- target
  const rc = g.rc, rk = g.rk, cv = g.cv;
  let wt0 = 0, wt1 = 0, wt2 = 0, wt3 = 0, wt4 = 0;
  {
    const f = (i: number) => {
      const r = rc[i], k = rk[i]; const role = i === 2 && k !== 0 ? ROLE_W_ALT[k] : i === 3 && k === 0 ? 0.4 : ROLE_W[i];
      const c = cv[i]; const cov = man ? c.man : c.zone * 0.55 + d.zoneAvg * 0.45;
      return role * DEPTH_MOD[k][depth] * Math.exp((r.q - 82) * 0.016 + ((depth === 3 ? r.deep : r.route) - cov) * 0.012);
    };
    wt0 = f(0); wt1 = f(1); wt2 = f(2); wt3 = f(3); wt4 = f(4);
  }
  let x = rand(st) * (wt0 + wt1 + wt2 + wt3 + wt4); let ti = 4;
  if ((x -= wt0) < 0) ti = 0; else if ((x -= wt1) < 0) ti = 1; else if ((x -= wt2) < 0) ti = 2; else if ((x -= wt3) < 0) ti = 3;
  const rcv = rc[ti], kind = rk[ti], cov = cv[ti];
  // air yards
  let air: number;
  if (depth === 0) air = -Math.floor(rand(st) * 5);
  else if (depth === 1) air = Math.floor(Math.pow(rand(st), 1.25) * 10);
  else if (depth === 2) air = 10 + Math.floor(Math.pow(rand(st), 1.35) * 10);
  else air = 20 + Math.floor(-Math.log(Math.max(1e-9, rand(st))) * 7.5);
  if (heave) air = toGoal;
  let endZone = false;
  if (air >= toGoal) { air = toGoal; endZone = true; }
  // defensive pass interference (spot foul)
  if (depth > 0 && rand(st) < [0, 0.006, 0.016, 0.04][depth] * d.penMult) {
    penalty(g, false, Math.max(1, Math.min(air, toGoal - 1)), 'defensive pass interference', true); return;
  }
  if (rand(st) < 0.0045) { penalty(g, true, 10, 'offensive pass interference', false); return; }
  // ---- completion
  const acc = depth <= 1 ? qb.accS : depth === 2 ? qb.accM : qb.accD;
  let covR = man ? cov.man : cov.zone * 0.55 + d.zoneAvg * 0.45;
  if (depth === 3) covR = covR * 0.7 + d.s[0].zone * 0.3;
  const open = depth === 3 ? rcv.deep : rcv.route;
  let pC = CMP_BASE[depth] + (acc - QB_BASE) * 0.0042 + (open - covR + edge) * 0.0048 + (rcv.hands - 81) * 0.002
    + (pa ? 0.02 : 0) - (pressured ? 0.13 : 0) + (blitz && !pressured ? 0.025 : 0) + (tD.twoHigh - 0.45) * (depth === 3 ? -0.08 : depth === 1 ? 0.04 : 0);
  if (toGoal <= 10) pC -= 0.045; if (endZone) pC -= 0.06;
  if (heave) pC = 0.07;
  if (pC > 0.95) pC = 0.95; else if (pC < 0.04) pC = 0.04;
  inc(g, qb, 'att'); inc(g, rcv, 'tgt'); o.stats.passAtt++; o.stats.plays++;
  const dirTxt = g.pbp ? `pass ${air >= 15 ? 'deep' : 'short'} ${DIRS[tx(g, 3)]}` : '';
  if (rand(st) < pC) {
    // ---- catch and run
    let yac = 0;
    if (!endZone) {
      const tck = cov.tck * 0.6 + d.s[0].tck * 0.4;
      const m = YAC_MEAN[depth] * Math.exp((rcv.yac - tck + edge) * 0.012);
      yac = Math.round(-Math.log(Math.max(1e-9, rand(st))) * m - 0.25);
      if (rand(st) < 0.03 * Math.exp((rcv.yac - 80) * 0.03)) yac += Math.round(-Math.log(Math.max(1e-9, rand(st))) * 17);
      if (yac < 0) yac = 0;
    }
    let y = air + yac; let td = endZone;
    if (y >= toGoal) { y = toGoal; td = true; }
    if (y < -8) y = -8;
    inc(g, qb, 'cmp'); inc(g, qb, 'pyd', y); inc(g, rcv, 'rec'); inc(g, rcv, 'recyd', y);
    o.stats.passCmp++; o.stats.passYds += y; o.stats.yds += y;
    const playSec = 5 + Math.min(10, Math.abs(y) * 0.15) + rand(st) * 2;
    const txt = g.pbp ? `${pre}${qb.nm} ${dirTxt} to ${rcv.nm} for ${yds(y)}` : '';
    if (td) {
      inc(g, qb, 'ptd'); inc(g, rcv, 'rectd'); if (g.pbp) g.pbp.push(`${txt}, TOUCHDOWN`);
      finish(g, y, true, playSec, false, `${rcv.nm} ${y}-yard pass from ${qb.nm}`, false); return;
    }
    const tk = rand(st) < 0.5 ? cov : tackler(g, y > 12 ? 2 : 1);
    if (rand(st) < 0.011 * Math.exp(-(rcv.bsec - 76) * 0.03)) {
      inc(g, rcv, 'fum');
      if (rand(st) < 0.5) { inc(g, tk, 'tkl'); fumbleLost(g, g.ball + y, rcv, tk, playSec, txt); return; }
    }
    creditTackle(g, tk, y > 12 ? 2 : 1, y < 0);
    const oob = rand(st) < (g.hurry ? 0.32 : 0.13);
    if (g.pbp) g.pbp.push(`${txt} (${oob ? 'pushed out of bounds' : 'tackle'} by ${tk.nm})`);
    const stops = oob && ((g.q === 2 && g.clock <= 120) || (g.q === 4 && g.clock <= 300));
    finish(g, y, false, playSec, !stops, '', rand(st) < (pressured ? 0.016 : 0.006) * d.penMult);
    return;
  }
  // ---- incomplete or intercepted
  let pI = INT_BASE[depth] * Math.exp(-(qb.dec - 82) * 0.032 + (cov.bsk - 80) * 0.02 - edge * 0.03) * (pressured ? 1.55 : 1) * (heave ? 2.5 : 1);
  if (pI > 0.5) pI = 0.5;
  const r2 = rand(st);
  if (r2 < pI) {
    const picker = depth === 3 && rand(st) < 0.35 ? d.s[0] : cov;
    inc(g, qb, 'int'); inc(g, picker, 'ints'); inc(g, picker, 'pd'); o.stats.to++; o.stats.intThrown++;
    g.drv!.plays++; if (g.down === 3) o.stats.thirdAtt++; else if (g.down === 4) o.stats.fourthAtt++;
    const spot = g.ball + air; // from the offence's goal line
    let ret = Math.round(-Math.log(Math.max(1e-9, rand(st))) * 11);
    tick(g, 6 + rand(st) * 3, 0);
    if (spot >= 100) {
      if (ret < 28) { if (g.pbp) g.pbp.push(`${pre}${qb.nm} ${dirTxt} intended for ${rcv.nm} INTERCEPTED by ${picker.nm} in the end zone — touchback`); changePoss(g, 20, 'Interception'); return; }
      ret += 0;
    }
    const nb = 100 - Math.min(99, spot) + ret;
    if (nb >= 100) {
      if (g.pbp) g.pbp.push(`${pre}${qb.nm} ${dirTxt} intended for ${rcv.nm} INTERCEPTED by ${picker.nm} and returned for a TOUCHDOWN`);
      inc(g, picker, 'dtd'); endDrive(g, 'Interception');
      touchdown(g, d, `${picker.nm} ${Math.max(1, Math.min(99, spot))}-yard interception return`, false); return;
    }
    if (g.pbp) g.pbp.push(`${pre}${qb.nm} ${dirTxt} intended for ${rcv.nm} INTERCEPTED by ${picker.nm} at the ${spotOf(Math.max(1, 100 - Math.min(99, spot)), d, o)}, returned ${ret} yards`);
    changePoss(g, nb, 'Interception'); return;
  }
  let brk = false; let cov2 = cov;
  if (r2 < pI + 0.34 * Math.exp((cov.bsk - 80) * 0.02)) { brk = true; if (rand(st) < 0.45) cov2 = g.onD[4 + Math.floor(rand(st) * (g.nD - 4))]; inc(g, cov2, 'pd'); }
  if (g.pbp) g.pbp.push(`${pre}${qb.nm} ${dirTxt} intended for ${rcv.nm} incomplete${brk ? ` (broken up by ${cov2.nm})` : ''}`);
  finish(g, 0, false, 5 + rand(st) * 2 + (depth === 3 ? 2 : 0), false, '', rand(st) < (pressured ? 0.014 : 0.003) * d.penMult);
  void kind;
}

function scramble(g: G, pre: string) {
  const o = g.off, st = g.st, qb = o.qb[0]; const toGoal = 100 - g.ball;
  let y = Math.round(randNorm(st, 6.2 + (qb.spd - 78) * 0.1 + (qb.run - 82) * 0.05, 5));
  if (rand(st) < 0.05) y += Math.round(-Math.log(Math.max(1e-9, rand(st))) * 14);
  if (y < -3) y = -3;
  let td = false; if (y >= toGoal) { y = toGoal; td = true; }
  inc(g, qb, 'car'); inc(g, qb, 'ryd', y); o.stats.rushAtt++; o.stats.rushYds += y; o.stats.yds += y; o.stats.plays++;
  const txt = g.pbp ? `${pre}${qb.nm} scrambles for ${yds(y)}` : '';
  const playSec = 6 + rand(st) * 3;
  if (td) { inc(g, qb, 'rtd'); if (g.pbp) g.pbp.push(`${txt}, TOUCHDOWN`); finish(g, y, true, playSec, false, `${qb.nm} ${y}-yard run`, false); return; }
  const tk = tackler(g, y > 8 ? 2 : 1);
  if (rand(st) < 0.012) { inc(g, qb, 'fum'); if (rand(st) < 0.45) { fumbleLost(g, g.ball + y, qb, tk, playSec, txt); return; } }
  const slide = rand(st) < 0.55;
  if (!slide) creditTackle(g, tk, 1, y < 0);
  if (g.pbp) g.pbp.push(slide ? `${txt} (slides)` : `${txt} (tackle by ${tk.nm})`);
  const oob = rand(st) < 0.2; const stops = oob && ((g.q === 2 && g.clock <= 120) || (g.q === 4 && g.clock <= 300));
  finish(g, y, false, playSec, !stops, '', rand(st) < 0.006 * g.def.penMult);
}

// ------------------------------------------------------------------ decisions
function fourthDown(g: G, diff: number, pFG: number): 0 | 1 | 2 { // 0 go, 1 field goal, 2 punt
  const o = g.off, st = g.st; const toGoal = 100 - g.ball, togo = g.togo, deficit = -diff, q = g.q, c = g.clock;
  let must = false;
  if (g.otPhase === 2 && diff < 0) must = true;
  else if (g.otPhase >= 1 && !g.playoff && c <= 120 && diff <= 0) must = true;
  else if (q === 4 && diff < 0) must = c <= 150 || (deficit > 8 && c <= 480) || (c <= 300 && toGoal <= 55 && deficit > 3);
  if (must) {
    if (deficit <= 3 && pFG >= 0.3) return 1;
    if (deficit > 8 && deficit <= 11 && pFG >= 0.6 && c > 70 && togo > 2) return 1;
    if (toGoal > 75 && togo > 10 && c > 200 && q === 4) return 2;
    return 0;
  }
  let p: number;
  if (togo <= 1) p = toGoal > 70 ? 0.14 : toGoal > 60 ? 0.34 : toGoal > 40 ? 0.68 : toGoal > 2 ? 0.55 : 0.62;
  else if (togo === 2) p = toGoal > 70 ? 0.03 : toGoal > 60 ? 0.12 : toGoal > 40 ? 0.42 : 0.27;
  else if (togo === 3) p = toGoal > 60 ? 0.012 : toGoal > 38 ? 0.28 : 0.13;
  else if (togo <= 5) p = toGoal > 60 ? 0.006 : toGoal > 36 ? 0.17 : 0.05;
  else if (togo <= 10) p = toGoal > 55 ? 0.003 : toGoal > 37 ? 0.11 : 0.012;
  else p = toGoal <= 55 && toGoal > 38 ? 0.03 : 0;
  p *= 0.62 + o.fourth;
  if (diff <= -9 && q >= 3) p *= 1.5; else if (diff > 0 && q === 4) p *= 0.7;
  if (q === 2 && c <= 30) p = 0;
  if (rand(st) < p) return 0;
  if (pFG >= (q === 2 && c <= 30 ? 0.25 : 0.5 - o.fourth * 0.06)) return 1;
  if (toGoal <= 36) return togo <= 12 ? 0 : 1;
  return 2;
}

function passProb(g: G, diff: number): number {
  const o = g.off; const togo = g.togo, down = g.down, toGoal = 100 - g.ball;
  let p = o.tO.passRate + PASS_ADJ;
  if (down === 1) p -= togo >= 10 ? 0.08 : 0.12;
  else if (down === 2) p += togo >= 8 ? 0.08 : togo <= 2 ? -0.2 : -0.02;
  else p = togo >= 7 ? 0.93 : togo >= 4 ? 0.86 : togo === 3 ? 0.72 : togo === 2 ? 0.5 : 0.28;
  if (toGoal <= 5 && down < 3) p -= 0.12;
  if (g.q === 4) {
    const tl = (900 - g.clock) / 900;
    if (diff < 0) p += Math.min(0.3, -diff / 14 * 0.14 + tl * 0.12); else if (diff > 0) p -= Math.min(0.3, diff / 14 * 0.12 + tl * 0.16);
  } else if (g.q === 3) { if (diff <= -14) p += 0.08; else if (diff >= 14) p -= 0.08; }
  if (g.hurry) p = Math.max(p, 0.88);
  else if (g.milk) p = Math.min(p, down === 3 && togo >= 5 ? 0.6 : 0.2);
  return p;
}

function scrimmage(g: G) {
  const o = g.off, d = g.def, st = g.st; const q = g.q, c = g.clock, late = q >= 4;
  const diff = o.score - d.score; const toGoal = 100 - g.ball;
  if (!g.drv) startDrive(g);
  // kneel-downs
  if (late && diff > 0 && g.down < 4) {
    const n = 4 - g.down; const stops = d.to + (q === 4 && c > 120 ? 1 : 0);
    if (n * 2 + Math.max(0, n - stops) * 40 >= c) { kneel(g); return; }
  }
  if (q === 2 && c <= 30 && g.ball <= 40 && g.down < 4) { kneel(g); return; }
  g.hurry = (q === 2 && c <= 120 && !(g.ball < 25 && c < 50)) || (q === 4 && diff < 0 && (c <= 300 || (diff <= -9 && c <= 540))) || (q === 4 && diff === 0 && c <= 120)
    || (q >= 5 && !g.playoff && diff <= 0 && c <= 150);
  g.milk = q === 4 && diff > 0 && (c <= 300 || (diff >= 14 && c <= 600));
  const pFG = fgProb(o.k, toGoal + 17);
  // last-seconds field goals
  const fgWins = late && diff <= 0 && diff >= -3;
  if ((q === 2 || fgWins) && c <= 25 && pFG >= 0.3 && (c <= 12 || o.to === 0 || g.down === 4 || (fgWins && pFG >= 0.6))) {
    if (fgWins && c > 4) { o.stats.top += c - 3; g.clock = 3; }
    fieldGoal(g); return;
  }
  if (q >= 5 && diff === 0 && g.otPhase >= 2 && pFG >= 0.88 && g.down >= 2) { fieldGoal(g); return; }
  let sneak = false;
  if (g.down === 4) {
    const dec = fourthDown(g, diff, pFG);
    if (dec === 1) { fieldGoal(g); return; }
    if (dec === 2) { punt(g); return; }
  }
  // pre-snap penalties
  const pp = rand(st);
  if (pp < 0.045) {
    if (pp < 0.025 * o.penMult * (o.home ? 0.92 : 1.08)) { penalty(g, true, 5, pp < 0.004 ? 'delay of game' : 'false start', false); return; }
    if (pp > 0.045 - 0.014 * d.penMult) { penalty(g, false, 5, pp > 0.041 ? 'encroachment' : 'defensive offside', false); return; }
  }
  const heave = c <= 8 && toGoal > 25 && (q === 2 || (late && diff < 0 && diff >= -8));
  const pPass = heave ? 1 : passProb(g, diff);
  const isPass = rand(st) < pPass;
  lineUp(g, isPass && (g.down >= 3 || g.hurry));
  if (isPass) passPlay(g, heave);
  else { if (g.togo <= 1 && g.down >= 3 && rand(st) < 0.3) sneak = true; runPlay(g, sneak); }
  if (rand(st) < INJ_PER_PLAY) injure(g);
}

// ------------------------------------------------------------------ injuries
function injure(g: G) {
  const st = g.st; const offSide = rand(st) < 0.5;
  const s = offSide ? g.onO[Math.floor(rand(st) * 11)] : g.onD[Math.floor(rand(st) * g.nD)];
  // the on-field arrays may be stale after a change of possession: work out the owner from the rosters
  const t = owner(g.home, s) ? g.home : g.away;
  if (rand(st) >= injuryRisk(s.pos, s.dur) / 1.7) return;
  if (!remove(t, s)) return;
  const inj = rollInjury(st);
  g.box.injuries!.push({ pid: s.id, desc: inj.desc, weeks: inj.weeks });
  if (g.pbp) g.pbp.push(`  INJURY: ${t.id} ${s.pos} ${s.nm} leaves the game (${inj.desc})`);
}
function owner(t: TC, s: SP): boolean {
  return t.qb.includes(s) || t.rb.includes(s) || t.fb.includes(s) || t.wr.includes(s) || t.te.includes(s) || t.ol.includes(s) || t.edge.includes(s) || t.dt.includes(s) || t.lb.includes(s) || t.cb.includes(s) || t.s.includes(s);
}
/** Takes a player out of his team's lineup for the rest of the game. Returns false if the unit cannot spare him. */
function remove(t: TC, s: SP): boolean {
  const i = t.ol.indexOf(s);
  if (i >= 0) { const sub = t.olBench.shift(); if (!sub) return false; t.ol[i] = sub; return true; }
  const units: [SP[], number][] = [[t.qb, 2], [t.rb, 2], [t.fb, 1], [t.wr, 4], [t.te, 2], [t.edge, 3], [t.dt, 3], [t.lb, 3], [t.cb, 4], [t.s, 3]];
  for (const [u, min] of units) {
    const j = u.indexOf(s); if (j < 0) continue;
    if (u.length < min) return false;
    u.splice(j, 1);
    for (const o of units) { if (o[0] !== u) { const k = o[0].indexOf(s); if (k >= 0 && o[0].length >= o[1]) o[0].splice(k, 1); } }
    if (t.kr === s) t.kr = t.rb[t.rb.length - 1]; if (t.pr === s) t.pr = t.wr[t.wr.length - 1];
    const k = t.st.indexOf(s); if (k >= 0 && t.st.length > 3) t.st.splice(k, 1);
    refresh(t); return true;
  }
  return false;
}

// ------------------------------------------------------------------ game flow
function endQuarter(g: G) {
  const h = g.home, a = g.away;
  if (g.q === 1 || g.q === 3) { g.q++; g.clock = 900; if (g.pbp) g.pbp.push(`--- ${qName(g.q)} --- ${a.id} ${a.score}, ${h.id} ${h.score}`); return; }
  if (g.q === 2) {
    endDrive(g, 'End of half');
    g.q = 3; g.clock = 900; h.to = 3; a.to = 3;
    g.kick = g.openRecv; g.kickSafety = false;
    if (g.pbp) g.pbp.push(`--- Q3 --- ${a.id} ${a.score}, ${h.id} ${h.score}`);
    return;
  }
  if (g.q === 4) {
    if (h.score !== a.score) { endDrive(g, 'End of game'); g.over = true; return; }
    endDrive(g, 'End of regulation');
    g.q = 5; g.clock = g.playoff ? 900 : 600; h.to = 2; a.to = 2; h.qtr[4] = 0; a.qtr[4] = 0;
    const recv = rand(g.st) < 0.5 ? h : a;
    g.otPhase = 1; g.otFirst = recv; g.kick = recv === h ? a : h; g.kickSafety = false;
    if (g.pbp) g.pbp.push(`--- Overtime --- ${a.id} ${a.score}, ${h.id} ${h.score}. ${recv.id} will receive`);
    return;
  }
  // end of an overtime period
  if (!g.playoff || h.score !== a.score) { endDrive(g, 'End of game'); g.over = true; return; }
  g.q++; g.clock = 900; h.to = 2; a.to = 2;
  if (g.q > 12) { // absurdly long game: settle it with a field goal by the team with the ball
    addPts(g, g.off, 3); scoreLine(g, g.off, `${g.off.k.nm} field goal`); endDrive(g, 'Field Goal'); g.over = true; return;
  }
  if (g.pbp) g.pbp.push(`--- ${qName(g.q)} ---`);
}

function potg(g: G): string | undefined {
  let best: string | undefined, bv = -1e9; const win = g.home.score >= g.away.score ? g.home : g.away;
  const mine: Record<string, boolean> = {};
  for (const u of [win.qb, win.rb, win.wr, win.te, win.edge, win.dt, win.lb, win.cb, win.s, [win.k]]) for (const s of u) mine[s.id] = true;
  for (const id in g.box.players) {
    const l = g.box.players[id];
    const v = (l.pyd || 0) / 22 + (l.ptd || 0) * 4 - (l.int || 0) * 3 + ((l.ryd || 0) + (l.recyd || 0)) / 9 + ((l.rtd || 0) + (l.rectd || 0)) * 6 - (l.fuml || 0) * 3
      + (l.sacks || 0) * 5 + (l.ints || 0) * 6 + (l.tkl || 0) * 0.6 + (l.tfl || 0) * 1.5 + (l.pd || 0) * 1.5 + (l.ff || 0) * 3 + (l.dtd || 0) * 6 + (l.fgm || 0) * 2.5 + ((l.krtd || 0) + (l.prtd || 0)) * 8
      + (mine[id] ? 3 : 0);
    if (v > bv) { bv = v; best = id; }
  }
  return best;
}

/**
 * Simulates one game play by play.
 * Mutates `game` only: sets played, homeScore, awayScore, quarters ([home[], away[]] with a fifth entry for overtime), ot and box
 * (box.team per team id with SimTeamStats, box.players per player id, box.drives, box.scoring, box.injuries, box.potg,
 * and box.pbp text when opts.keepPbp). Advances state.rng. Does NOT touch players, teams, depth charts or standings:
 * the caller applies results, stats and the injuries listed in box.injuries ({ pid, desc, weeks }, weeks >= 1).
 * Playoff games (game.type !== 'REG') are played until there is a winner; regular-season games can end tied after one 10-minute overtime.
 * Team stat notes: passYds is net of sack yards (sum of receivers' recyd minus sackYds); `sacks` are sacks made by that team's defence;
 * `to` are turnovers committed. Player line extras beyond the standard keys: skyd, fuml, fr, dtd, krtd, prtd, sacksAllowed, pressuresAllowed.
 */
export function simulateGame(state: GameState, game: Game, opts?: SimOptions): GameBox {
  if (!ovrWeights('QB').dec && state.meta?.ovrWeights) setOvrWeights(state.meta);
  const home = mkTeam(state, game.home, true), away = mkTeam(state, game.away, false);
  const box: GameBox = { team: { [home.id]: home.stats, [away.id]: away.stats }, players: {}, drives: [], scoring: [], injuries: [] };
  const g: G = {
    st: state, box, home, away, off: away, def: home, playoff: game.type !== 'REG',
    q: 1, clock: 900, ball: 30, down: 1, togo: 10, over: false, kick: null, kickSafety: false, openRecv: home,
    otPhase: 0, otFirst: null, pbp: opts?.keepPbp ? [] : null, drives: box.drives!, scoring: box.scoring!, drv: null, tempo: 32,
    hurry: false, milk: false, edge: 0,
    rc: new Array(5), rk: [0, 0, 0, 1, 2], cv: new Array(5), onO: new Array(11), onD: new Array(12), nD: 0, dE: new Array(2), dT: new Array(3), nT: 2, dL: new Array(3), nL: 2, dC: new Array(4), nC: 3,
    rbOn: home.rb[0], blitz: false, man: false,
  };
  // starters
  for (const t of [home, away]) {
    const d34 = t.front === '3-4';
    const st = [t.qb[0], t.rb[0], ...t.wr.slice(0, 3), t.te[0], ...t.ol, ...t.edge.slice(0, 2), ...t.dt.slice(0, d34 ? 3 : 2), ...t.lb.slice(0, d34 ? 2 : 3), ...t.cb.slice(0, 2), ...t.s.slice(0, 2)];
    for (const s of st) ln(g, s).gs = 1;
    ln(g, t.k); ln(g, t.p);
  }
  if (g.pbp) g.pbp.push(`${away.id} at ${home.id}`, '--- Q1 ---');
  const recv = rand(state) < 0.5 ? home : away;
  g.openRecv = recv; g.kick = recv === home ? away : home;
  let guard = 0;
  while (!g.over && guard++ < 3000) {
    if (g.kick) kickoff(g); else scrimmage(g);
    if (!g.over && g.clock <= 0) endQuarter(g);
  }
  if (g.drv) endDrive(g, 'End of game');
  if (g.playoff && home.score === away.score) { const t = rand(state) < 0.5 ? home : away; addPts(g, t, 3); scoreLine(g, t, `${t.k.nm} field goal`); }
  for (const t of [home, away]) { t.stats.top = Math.round(t.stats.top); }
  game.played = true; game.homeScore = home.score; game.awayScore = away.score; game.ot = g.q >= 5;
  game.quarters = [home.qtr.slice(), away.qtr.slice()];
  box.potg = potg(g);
  if (g.pbp) { g.pbp.push(`FINAL${game.ot ? ' (OT)' : ''}: ${away.id} ${away.score}, ${home.id} ${home.score}`); box.pbp = g.pbp; }
  game.box = box;
  return box;
}
