import type { GameState, Player, Prospect, ScoutView, PosGroup, Attrs, Pos, Staff } from './types';
import { GROUP_OF, POS_GROUPS } from './types';
import { hashNorm, hash01 } from './rng';
import { clamp } from './util';
import { calcOvr, schemeIdFor } from './ratings';
import { SCOUT_CONF_KEY } from './people';
import { SCHEME } from './schemes';
import { isAfter } from './calendar';

export const SCOUT_ROWS = ['SEC', 'Big Ten', 'Big 12', 'ACC', 'NFL'] as const;
export const ACC_LABEL = (a: number) => (a >= 0.86 ? 'Very High' : a >= 0.72 ? 'High' : a >= 0.56 ? 'Average' : a >= 0.4 ? 'Low' : 'Very Low');
const isProspect = (x: Player | Prospect): x is Prospect => (x as Prospect).school !== undefined && (x as Player).status === undefined;

/** Effort points available: college rows share the college budget, the NFL row uses the pro budget. */
export function scoutingPools(s: GameState): { college: number; pro: number } {
  const f = s.teams[s.userTeam].finance;
  return { college: Math.round(6 + f.scoutingCollege * 5), pro: Math.round(2 + f.scoutingPro * 4) };
}
export function effortUsed(s: GameState): { college: number; pro: number } {
  let college = 0, pro = 0;
  for (const row of SCOUT_ROWS) for (const g of POS_GROUPS) { const v = s.scouting.effort[row]?.[g] ?? 0; if (row === 'NFL') pro += v; else college += v; }
  return { college, pro };
}
export function setEffort(s: GameState, row: string, group: PosGroup, pips: number): boolean {
  const cur = s.scouting.effort[row]?.[group] ?? 0; const next = clamp(Math.round(pips), 0, 3);
  const pools = scoutingPools(s), used = effortUsed(s);
  const isPro = row === 'NFL';
  if (next > cur && (isPro ? used.pro : used.college) + (next - cur) > (isPro ? pools.pro : pools.college)) return false;
  (s.scouting.effort[row] ??= {})[group] = next; return true;
}
/** Head scout allocates effort by team need (used when scouting is delegated, and for a sensible default). */
export function autoAllocate(s: GameState) {
  const t = s.teams[s.userTeam]; const pools = scoutingPools(s);
  const need = (g: PosGroup) => { let n = 30; for (const pos in t.needs ?? {}) if (GROUP_OF[pos as Pos] === g) n = Math.max(n, t.needs![pos as Pos] ?? 0); return g === 'K/P' ? 5 : n; };
  s.scouting.effort = {};
  const cells: { row: string; g: PosGroup; w: number }[] = [];
  for (const row of SCOUT_ROWS) for (const g of POS_GROUPS) cells.push({ row, g, w: need(g) * (row === 'SEC' || row === 'Big Ten' ? 1.15 : 1) + hash01(row, g) * 5 });
  for (const kind of ['college', 'pro'] as const) {
    let left = pools[kind]; const list = cells.filter(c => (c.row === 'NFL') === (kind === 'pro')).sort((a, b) => b.w - a.w);
    for (let pass = 0; pass < 3 && left > 0; pass++) for (const c of list) { if (left <= 0) break; if (pass > 0 && c.w < 45) continue; const cur = s.scouting.effort[c.row]?.[c.g] ?? 0; if (cur < 3) { (s.scouting.effort[c.row] ??= {})[c.g] = cur + 1; left--; } }
  }
}

function scoutOf(s: GameState): Staff | undefined { return s.staff[s.teams[s.userTeam].scout ?? '']; }
function scoutSkill(sc: Staff | undefined, conf: string): number {
  if (!sc) return 40;
  const k = SCOUT_CONF_KEY[conf]; if (k) return sc.ratings[k] ?? 50;
  return (sc.ratings.sec + sc.ratings.big10 + sc.ratings.big12 + sc.ratings.acc) / 4; // outside the four power conferences: average of the four
}

/** Accuracy (0-1) of the user's current read on a player or prospect. */
export function accuracy(s: GameState, x: Player | Prospect): number {
  const sc = scoutOf(s); const group = GROUP_OF[x.pos];
  if (isProspect(x)) {
    const skill = scoutSkill(sc, x.conf);
    const row = SCOUT_CONF_KEY[x.conf] ? x.conf : null;
    const eff = row ? (s.scouting.effort[row]?.[group] ?? 0) : avgCollegeEffort(s, group);
    let a = 0.22 + (skill - 40) / 60 * 0.3 + eff * 0.085;
    if (s.scouting.watch.includes(x.id)) a += 0.12;
    if (isAfter(s, 'combine')) a += 0.07; if (isAfter(s, 'proDays')) a += 0.04;
    if (s.scouting.visits.includes(x.id)) a += 0.1;
    // the season itself adds tape: accuracy grows from September to January
    a += clamp((monthsInto(s) / 5) * 0.08, 0, 0.08);
    return clamp(a, 0.15, 0.97);
  }
  if (x.team === s.userTeam) return clamp(0.86 + ((sc?.ratings.nfl ?? 50) - 50) / 500 + Math.min(x.yearsWithTeam ?? 1, 4) * 0.02, 0.8, 0.98);
  const eff = s.scouting.effort.NFL?.[group] ?? 0;
  let a = 0.4 + ((sc?.ratings.nfl ?? 45) - 40) / 60 * 0.3 + eff * 0.07 + Math.min(x.exp, 6) * 0.015;
  if (x.exp === 0) a -= 0.06;
  return clamp(a, 0.25, 0.95);
}
function avgCollegeEffort(s: GameState, g: PosGroup) { let t = 0; for (const r of ['SEC', 'Big Ten', 'Big 12', 'ACC']) t += s.scouting.effort[r]?.[g] ?? 0; return t / 4; }
function monthsInto(s: GameState) { const d = new Date(s.date + 'T12:00:00Z'); return (d.getUTCFullYear() - 2026) * 12 + d.getUTCMonth() - 8; }

/** The scout's estimate. Errors are stable per (scout, player, attribute) and shrink as accuracy rises, so reports converge instead of jumping around. */
export function estimate(s: GameState, x: Player | Prospect, acc = accuracy(s, x)): { ovr: number; pot: number; attrs: Attrs } {
  const sc = scoutOf(s); const sid = sc?.id ?? 'none';
  const spread = (1 - acc) * 22;
  const attrs: Attrs = {};
  const bias = hashNorm(sid, x.id, 'bias') * spread * 0.45;   // a scout tends to be high or low on a player as a whole
  const pref = sc?.pref ?? 0;
  for (const k in x.attrs) {
    const tools = k === 'spd' || k === 'str' || k === 'agi';
    const prefTilt = (tools ? -pref : pref) * (1 - acc) * 4 * (x.attrs[k] > 75 ? 1 : -0.3);
    attrs[k] = Math.round(clamp(x.attrs[k] + bias + hashNorm(sid, x.id, k) * spread * 0.6 + prefTilt, 25, 99));
  }
  const team = s.teams[s.userTeam];
  const ovr = calcOvr(attrs, x.pos);
  let pot = Math.round(clamp(x.pot + bias * 0.6 + hashNorm(sid, x.id, 'pot') * spread * 0.9, ovr, 99));
  if (!isProspect(x) && x.age >= 29) pot = Math.min(pot, ovr + (x.age >= 31 ? 0 : 2));   // nobody projects growth for a veteran
  void team;
  return { ovr, pot, attrs };
}

/** What the UI should show for a player: scout estimate (default) or the truth when ratings are set to visible. */
export function shown(s: GameState, x: Player | Prospect): { ovr: number; pot: number; attrs: Attrs; acc: number; schemeOvr: number } {
  const team = s.teams[s.userTeam];
  if (!s.settings.ratingsHidden) return { ovr: x.ovr, pot: x.pot, attrs: x.attrs, acc: 1, schemeOvr: calcOvr(x.attrs, x.pos, schemeIdFor(team, x.pos)) };
  const acc = accuracy(s, x); const e = estimate(s, x, acc);
  return { ...e, acc, schemeOvr: calcOvr(e.attrs, x.pos, schemeIdFor(team, x.pos)) };
}
/** Free, less accurate public view: media grades and consensus boards. */
export function mediaView(s: GameState, x: Player | Prospect): { ovr: number; pot: number; attrs: Attrs; acc: number; schemeOvr: number } {
  const acc = isProspect(x) ? 0.42 : 0.6; const spread = (1 - acc) * 20; const attrs: Attrs = {};
  const bias = hashNorm('media', x.id) * spread * 0.5;
  for (const k in x.attrs) attrs[k] = Math.round(clamp(x.attrs[k] + bias + hashNorm('media', x.id, k) * spread * 0.6, 25, 99));
  const ovr = isProspect(x) ? Math.round(x.mediaGrade) : calcOvr(attrs, x.pos);
  return { ovr, pot: Math.round(clamp(x.pot + bias + hashNorm('media', x.id, 'pot') * spread, ovr, 99)), attrs, acc, schemeOvr: ovr };
}

const ATTR_WORDS: Record<string, [string, string]> = {
  arm: ['a big arm', 'limited arm strength'], sac: ['accurate on short throws', 'scattershot underneath'], mac: ['accurate over the middle', 'misses intermediate windows'], dac: ['a good deep ball', 'a poor deep ball'],
  pkt: ['poise in the pocket', 'drifts into pressure'], dec: ['sound decision-making', 'forces throws'], mob: ['real mobility', 'heavy feet'], run: ['a threat as a runner', 'little threat as a runner'],
  vis: ['excellent vision', 'misses cutback lanes'], elu: ['makes people miss', 'goes down on first contact'], pwr: ['runs through contact', 'lacks power'], rec: ['reliable out of the backfield', 'limited as a receiver'],
  pbk: ['holds up in pass protection', 'a liability in pass protection'], bsec: ['secure with the ball', 'puts the ball on the ground'], rte: ['a polished route runner', 'raw routes'], hnd: ['dependable hands', 'drops catchable balls'],
  rel: ['beats press off the line', 'gets held up by press'], cit: ['wins contested catches', 'struggles in traffic'], yac: ['dangerous after the catch', 'offers little after the catch'], blk: ['a willing blocker', 'an indifferent blocker'],
  rbk: ['moves people in the run game', 'gets moved in the run game'], zon: ['mobile enough for zone schemes', 'struggles to reach in zone schemes'], anc: ['anchors against power', 'gets walked back by power'], tec: ['refined technique', 'sloppy technique'],
  prs: ['a natural pass rusher', 'offers little rush'], bnd: ['bends the edge', 'stiff around the corner'], pmv: ['heavy hands and power moves', 'lacks a power move'], rdf: ['stout against the run', 'a liability against the run'],
  tck: ['a sure tackler', 'misses tackles'], drp: ['comfortable dropping into coverage', 'lost in space'], shd: ['sheds blocks', 'stays blocked'], cov: ['covers backs and tight ends', 'a target in coverage'],
  blz: ['an effective blitzer', 'not a blitz threat'], ins: ['diagnoses quickly', 'slow to diagnose'], man: ['sticky in man coverage', 'struggles in man coverage'], zcv: ['instinctive in zone', 'late to react in zone'],
  prc: ['physical in press', 'avoids press'], bsk: ['ball skills to finish', 'gets hands on few passes'], rng: ['sideline-to-sideline range', 'limited range'], kpw: ['a strong leg', 'limited range'], kac: ['accurate', 'inconsistent'],
  ppw: ['a booming leg', 'short hang time'], pac: ['places the ball well', 'outkicks coverage'], snp: ['reliable snaps', 'erratic snaps'], spd: ['real speed', 'below-average speed'], str: ['plays strong', 'needs strength'], agi: ['quick feet', 'limited agility'], awr: ['a high football IQ', 'still learning the game'],
};
/** A paragraph in a scout's voice, built from the estimated ratings. */
export function scoutReport(s: GameState, x: Player | Prospect): string {
  const v = shown(s, x); const sc = scoutOf(s); const keys = Object.keys(v.attrs);
  const sorted = keys.slice().sort((a, b) => v.attrs[b] - v.attrs[a]);
  const best = sorted.slice(0, 3).map(k => ATTR_WORDS[k]?.[0]).filter(Boolean); const worst = sorted.slice(-2).map(k => ATTR_WORDS[k]?.[1]).filter(Boolean);
  const team = s.teams[s.userTeam]; const sch = SCHEME[schemeIdFor(team, x.pos) ?? '']; const fit = v.schemeOvr - v.ovr;
  const level = v.ovr >= 88 ? 'one of the best at his position' : v.ovr >= 80 ? 'a quality starter' : v.ovr >= 73 ? 'a capable starter' : v.ovr >= 66 ? 'a rotational player' : 'depth';
  const who = isProspect(x) ? `${x.name} is a ${x.classYear?.toLowerCase() || 'draft-eligible'} ${x.pos} from ${x.school}.` : `${x.name} is a ${Math.floor(x.age)}-year-old ${x.pos}.`;
  const up = v.pot - v.ovr >= 8 ? ' There is a lot of growth left.' : v.pot - v.ovr >= 4 ? ' He has some room to grow.' : isProspect(x) ? ' He is close to a finished product.' : '';
  const fitTxt = sch ? (fit >= 2 ? ` He fits what we do in our ${sch.name} scheme.` : fit <= -2 ? ` He is an awkward fit for our ${sch.name} scheme.` : '') : '';
  const conf = v.acc < 0.5 ? ' I have not seen enough of him to be sure.' : '';
  return `${who} I see him as ${level}. He shows ${best.join(', ')}.${worst.length ? ` On the other side, he ${worst.length > 1 ? 'has' : 'has'} ${worst.join(' and ')}.` : ''}${up}${fitTxt}${conf}${sc ? ` — ${sc.name}` : ''}`;
}

/** Record a snapshot of the scout's view when it has changed meaningfully (drives the scouting-history table and charts). */
export function snapshot(s: GameState, x: Player | Prospect) {
  const v = shown(s, x); const sv: ScoutView = (s.scouting.views[x.id] ??= { ovr: v.ovr, pot: v.pot, attrs: v.attrs, acc: v.acc, history: [] });
  const last = sv.history[sv.history.length - 1];
  if (!last || last.ovr !== v.ovr || last.pot !== v.pot || Math.abs(last.acc - v.acc) > 0.05) sv.history.push({ date: s.date, ovr: v.ovr, pot: v.pot, acc: v.acc });
  if (sv.history.length > 40) sv.history.shift();
  sv.ovr = v.ovr; sv.pot = v.pot; sv.attrs = v.attrs; sv.acc = v.acc;
}
/** Monthly refresh for the user's own roster, watch list and board. */
export function refreshScouting(s: GameState) {
  for (const p of Object.values(s.players)) if (p.team === s.userTeam) snapshot(s, p);
  const ids = new Set([...s.scouting.watch, ...s.scouting.board.slice(0, 120)]);
  for (const id of ids) { const pr = s.prospects[id]; if (pr) snapshot(s, pr); }
}

export const WATCH_MAX = 15, VISIT_MAX = 30;
export function toggleWatch(s: GameState, id: string): boolean {
  const i = s.scouting.watch.indexOf(id);
  if (i >= 0) { s.scouting.watch.splice(i, 1); return true; }
  if (s.scouting.watch.length >= WATCH_MAX) return false;
  s.scouting.watch.push(id); return true;
}
const MED = (risk: number) => (risk < 20 ? 'A' : risk < 38 ? 'B' : risk < 58 ? 'C' : risk < 78 ? 'D' : 'F');
/** A pre-draft visit: sharper personality read and a medical grade from the team doctor. */
export function scheduleVisit(s: GameState, id: string): string | null {
  const pr = s.prospects[id]; if (!pr) return 'Unknown prospect';
  if (!isAfter(s, 'visits') || isAfter(s, 'draft')) return 'Visits are only allowed between April 1 and the day before the draft.';
  if (s.scouting.visits.includes(id)) return 'Already visited.';
  if (s.scouting.visits.length >= VISIT_MAX) return 'All 30 visits are used.';
  s.scouting.visits.push(id);
  const doc = s.staff[s.teams[s.userTeam].doctor ?? '']; const skill = doc?.ratings.draftMedical ?? 45;
  const noise = hashNorm(doc?.id ?? 'nodoc', id, 'med') * (100 - skill) * 0.35;
  const sv = (s.scouting.views[id] ??= { ovr: pr.ovr, pot: pr.pot, attrs: {}, acc: 0, history: [] });
  sv.medicalGrade = MED(clamp(pr.medical + noise, 0, 100)); sv.characterFlag = pr.character + hashNorm('char', id) * 12 > 62; sv.visited = true;
  sv.pers = { ...pr.pers };
  snapshot(s, pr);
  return null;
}
/** Personality as the user sees it: exact after a visit or for his own players, otherwise a noisy read. */
export function shownPersonality(s: GameState, x: Player | Prospect) {
  const exact = !s.settings.ratingsHidden || (!isProspect(x) && x.team === s.userTeam) || s.scouting.views[x.id]?.visited;
  if (exact) return x.pers;
  const acc = accuracy(s, x); const out: Record<string, number> = {};
  for (const k in x.pers) out[k] = Math.round(clamp((x.pers as any)[k] + hashNorm('pers', x.id, k) * (1 - acc) * 30, 5, 99));
  return out as unknown as typeof x.pers;
}
/** Head scout builds (or rebuilds) the draft board from his own estimates, weighting need a little. */
export function autoBoard(s: GameState) {
  const t = s.teams[s.userTeam];
  const val = (p: Prospect) => { const v = shown(s, p); const need = (t.needs?.[p.pos] ?? 40) / 100; const posW = p.pos === 'K' || p.pos === 'P' || p.pos === 'LS' ? -14 : p.pos === 'QB' ? 3 : 0; return v.ovr * 0.45 + v.pot * 0.55 + need * 3 + posW; };
  s.scouting.board = Object.values(s.prospects).filter(p => !p.drafted && !s.scouting.dnd.includes(p.id)).sort((a, b) => val(b) - val(a)).map(p => p.id);
}
