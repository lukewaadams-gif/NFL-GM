// Draft engine: order, AI boards and selections, draft-day trades, rookie signing, undrafted free agents and grades.
import type { GameState, DraftPick, Prospect, Player, Contract, ContractYear, Pos, TradeProposal, TradeAsset, DraftState } from './types';
import { ALL_POS } from './types';
import { rand, randNorm, chance, shuffle, weighted, nextId, hashNorm, hash01 } from './rng';
import { addDays, clamp, round } from './util';
import { POS_VALUE } from './ratings';
import { chartValue, pickValue, teamNeeds, teamStrategy, teamPlayers, nextDraftSeason, invalidateValueCache, describeAsset } from './value';
import { executeTrade, resolvePickConditions } from './trade';
import { rookieOvrCurve, generateFiller } from './prospects';

/** Hook for cap.ts: supplies the slotted rookie contract for an overall pick in a draft year. Without it a simple slotted deal is used. */
export const draftHooks: { rookieContract?: (state: GameState, overallPick: number, year: number) => Contract } = {};

/** DraftState plus the needs snapshot taken when the draft starts (requested addition to types.ts). */
export interface DraftStateX extends DraftState { needsAtStart?: Record<string, Partial<Record<Pos, number>>> }
export interface DraftLogEntry { pick: number; round: number; team: string; pid: string; note?: string }
export interface AdvanceResult { picks: DraftLogEntry[]; stopped: 'user' | 'offer' | 'done' | null; offers: TradeProposal[]; trades: string[] }

const ST = (p: Pos) => p === 'K' || p === 'P' || p === 'LS';
const rostered = (p: Player) => p.status === 'A' || p.status === 'PS' || p.status === 'IR' || p.status === 'PUP' || p.status === 'SUSP';
const availableProspect = (p: Prospect) => !p.drafted && p.declared !== false;

// ---------------------------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------------------------
/**
 * Builds the order for the draft of `season` from the standings and playoff results of season-1 and sets DraftPick.pick on every
 * unused pick of that season in state.picks (ownership as traded). Non-playoff clubs pick first by record, then strength of
 * schedule (weaker schedule first); playoff clubs follow by round eliminated, then record. Same order in every round (the real
 * rotation of tied clubs is not modelled); compensatory picks (comp:true) go to the end of rounds 3-7. Settles conditional picks
 * first. Returns the ordered picks (the same objects as in state.picks).
 */
export function buildDraftOrder(state: GameState, season: number): DraftPick[] {
  resolvePickConditions(state, season);
  const prev = season - 1; const ids = Object.keys(state.teams);
  const rec: Record<string, { pct: number; level: number; sos: number }> = {};
  for (const id of ids) {
    const h = state.history.find(x => x.team === id && x.season === prev); const r = state.teams[id].record;
    const w = h ? h.w : r?.w ?? 0, l = h ? h.l : r?.l ?? 0, t = h ? h.t : r?.t ?? 0; const gp = w + l + t;
    const lv = h ? (h.champion ? 5 : h.playoff === 'SB' ? 4 : h.playoff === 'CON' ? 3 : h.playoff === 'DIV' ? 2 : h.playoff === 'WC' ? 1 : 0) : 0;
    rec[id] = { pct: gp ? (w + t / 2) / gp : 0.5, level: lv, sos: 0.5 };
  }
  const LV: Record<string, number> = { WC: 1, DIV: 2, CON: 3, SB: 4 };
  const po = state.games.filter(g => g.season === prev && g.type !== 'REG' && g.played && g.homeScore != null && g.awayScore != null);
  if (po.length) {
    for (const id of ids) rec[id].level = 0;
    const lost = new Set<string>();
    for (const g of po) {
      const homeWon = g.homeScore! > g.awayScore!; const loser = homeWon ? g.away : g.home, winner = homeWon ? g.home : g.away;
      if (rec[loser]) { rec[loser].level = LV[g.type]; lost.add(loser); }
      if (g.type === 'SB' && rec[winner]) rec[winner].level = 5;
    }
    // playoffs still running: clubs that have only won so far rank behind the losers of the round they won
    for (const g of po) { const winner = g.homeScore! > g.awayScore! ? g.home : g.away; if (rec[winner] && !lost.has(winner) && g.type !== 'SB') rec[winner].level = Math.max(rec[winner].level, LV[g.type] + 0.5); }
  }
  const opp: Record<string, string[]> = {};
  for (const g of state.games) if (g.season === prev && g.type === 'REG' && g.played) { (opp[g.home] = opp[g.home] || []).push(g.away); (opp[g.away] = opp[g.away] || []).push(g.home); }
  for (const id of ids) if (opp[id]?.length) rec[id].sos = opp[id].reduce((a, o) => a + (rec[o]?.pct ?? 0.5), 0) / opp[id].length;
  const sorted = ids.slice().sort((a, b) => rec[a].level - rec[b].level || rec[a].pct - rec[b].pct || rec[a].sos - rec[b].sos || hash01(season, a) - hash01(season, b));
  const slot: Record<string, number> = {}; sorted.forEach((id, i) => { slot[id] = i + 1; });
  const picks = state.picks.filter(k => k.season === season && !k.used);
  picks.sort((a, b) => a.round - b.round || (a.comp && a.round >= 3 ? 1 : 0) - (b.comp && b.round >= 3 ? 1 : 0) || (slot[a.orig] ?? 99) - (slot[b.orig] ?? 99));
  picks.forEach((k, i) => { k.pick = i + 1; });
  return picks;
}

/**
 * Opens the draft for the next draft season: builds the order, refreshes every club's needs and strategy and creates state.draft.
 * Mutates state.draft, state.picks (pick numbers) and team.needs/strategy. Does not change state.phase.
 */
export function startDraft(state: GameState, season = nextDraftSeason(state)): DraftState {
  const order = buildDraftOrder(state, season);
  const needs: Record<string, Partial<Record<Pos, number>>> = {};
  for (const t in state.teams) { needs[t] = { ...teamNeeds(state, t) }; teamStrategy(state, t); }
  const d: DraftStateX = { season, order, current: 0, done: order.length === 0, paused: false, log: [], needsAtStart: needs };
  state.draft = d;
  return d;
}

// ---------------------------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------------------------
const CONF_KEY: Record<string, string> = { SEC: 'sec', 'Big Ten': 'big10', 'Big 12': 'big12', ACC: 'acc' };
/** What a club believes a prospect's current and potential ratings are: the user's scouting views for his club, otherwise truth blurred by the club scout's rating for that conference. Pure and stable. */
export function teamView(state: GameState, teamId: string, p: Prospect): { ovr: number; pot: number } {
  if (teamId === state.userTeam) { const v = state.scouting?.views?.[p.id]; if (v) return { ovr: v.ovr, pot: v.pot }; }
  const team = state.teams[teamId]; const sc = team?.scout ? state.staff[team.scout] : undefined;
  const k = CONF_KEY[p.conf]; const r = sc ? (k ? sc.ratings[k] : ((sc.ratings.sec ?? 55) + (sc.ratings.acc ?? 55)) / 2 - 8) ?? 55 : 50 + hash01(teamId, 'scoutq') * 30;
  const sd = clamp(5.5 - r / 22, 1.2, 4.5);
  const ovr = p.ovr + hashNorm(teamId, p.id, 'o') * sd;
  return { ovr, pot: Math.max(ovr, p.pot + hashNorm(teamId, p.id, 'p') * sd * 1.5) };
}
function hasFranchiseQb(state: GameState, teamId: string): boolean {
  return teamPlayers(state, teamId).some(p => p.pos === 'QB' && rostered(p) && ((p.age <= 30 && p.ovr >= 82) || (p.age <= 26 && p.ovr >= 74 && p.pot >= 84 && p.draft?.round === 1 && p.exp <= 3)));
}
function bestQb(state: GameState, teamId: string): number { return Math.max(0, ...teamPlayers(state, teamId).filter(p => p.pos === 'QB' && rostered(p)).map(p => p.ovr)); }
function draftedByPos(state: GameState, teamId: string, pos: Pos): number {
  const d = state.draft; if (!d) return 0; let n = 0;
  for (const e of d.log) if (e.team === teamId && state.prospects[e.pid]?.pos === pos) n++;
  return n;
}
/**
 * A club's grade for a prospect at a given round (higher = picks him sooner; -Infinity = will not pick him now). Pure.
 * Blends the club's own view of talent (potential weighs more for risk-taking GMs) with the consensus board, then adds
 * positional value and need and subtracts medical and character worries. Kickers, punters and long snappers are off the board
 * before round 5; a club with a young franchise quarterback will not take one in the first two rounds.
 */
export function boardScore(state: GameState, teamId: string, p: Prospect, round: number): number {
  const team = state.teams[teamId]; const risk = clamp((team.gm?.risk ?? 50) / 100, 0, 1);
  const needs = team.needs ?? teamNeeds(state, teamId); const need = needs[p.pos] ?? 50;
  const v = teamView(state, teamId, p); const wPot = 0.4 + 0.3 * risk;
  const own = (1 - wPot) * v.ovr + wPot * v.pot;
  const r = p.consensusRank ?? 330; const cons = rookieOvrCurve(r) + wPot * (10.5 - 3 * Math.min(1, r / 200));
  let s = 0.7 * own + 0.3 * cons;
  if (ST(p.pos)) { if (round < 5 || need < 58) return -Infinity; s = own - 12 + (need - 50) / 50 * 6; }
  else s += (POS_VALUE[p.pos] - 0.45) * 7 + (need - 50) / 50 * (round <= 1 ? 2.5 : 3.5);
  if (p.pos === 'QB') {
    if (hasFranchiseQb(state, teamId)) { if (round <= 2) return -Infinity; s -= 3; }
    else { const b = bestQb(state, teamId); if (b < 76 && round <= 2) s += 1.5; else if (b >= 80) s -= 2; }
  }
  const med = p.medical + hashNorm(teamId, p.id, 'med') * 10, chr = p.character + hashNorm(teamId, p.id, 'chr') * 12;
  s -= Math.max(0, med - 45) * 0.1 * (1.3 - risk) + Math.max(0, chr - 45) * 0.08 * (1.3 - risk);
  s -= draftedByPos(state, teamId, p.pos) * (p.pos === 'QB' || ST(p.pos) ? 10 : 2.5);
  return s;
}
function rankedBoard(state: GameState, teamId: string, round: number, limit = 40): { p: Prospect; s: number }[] {
  const out: { p: Prospect; s: number }[] = [];
  for (const id in state.prospects) { const p = state.prospects[id]; if (!availableProspect(p)) continue; const s = boardScore(state, teamId, p, round); if (s > -Infinity) out.push({ p, s }); }
  out.sort((a, b) => b.s - a.s);
  return out.slice(0, limit);
}

// ---------------------------------------------------------------------------------------------
// Rookie contracts and signing
// ---------------------------------------------------------------------------------------------
/** Fallback slotted rookie deal: four years, total by pick number scaled to the cap, 25% yearly raises, first-rounders fully guaranteed with a fifth-year option. */
export function slottedRookieContract(state: GameState, overall: number, year: number): Contract {
  const pts: [number, number][] = [[1, 48.8], [2, 46.6], [5, 40.9], [10, 26.5], [16, 19.6], [32, 14.7], [33, 11.9], [64, 7.3], [100, 6], [140, 4.95], [180, 4.5], [220, 4.33], [262, 4.26]];
  let total = pts[pts.length - 1][1];
  for (let i = 1; i < pts.length; i++) if (overall <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; total = y0 + (y1 - y0) * (Math.max(1, overall) - x0) / (x1 - x0); break; }
  const cap = state.capByYear[year] ?? state.meta.cap[year] ?? 301.2; const scale = cap / 279.2;
  total *= scale;
  const mins = [0, 1, 2, 3].map(i => (state.meta.minSalary?.[String(i)] ?? 0.885 + 0.1 * i) * (cap / (state.meta.cap[state.meta.season] ?? cap)));
  const y1 = total / 5.5; let pro = y1 - mins[0]; let bases: number[];
  if (pro > 0.02) { bases = [0, 1, 2, 3].map(i => Math.max(mins[i], y1 * (1 + 0.25 * i) - pro)); }
  else { bases = mins.slice(); pro = Math.max(0, (total - mins.reduce((a, b) => a + b, 0)) / 4); }
  const rnd = overall <= 32 ? 1 : overall <= 64 ? 2 : 3;
  const years: ContractYear[] = bases.map((b, i) => ({ y: year + i, base: round(b, 3), pro: round(pro, 3), roster: 0, workout: 0, option: 0, gtd: rnd === 1 ? round(b, 3) : rnd === 2 && i < 2 ? round(b, 3) : 0, void: false }));
  const tot = round(years.reduce((a, y) => a + y.base + y.pro, 0), 3);
  const c: Contract = { signed: year, years, apy: round(tot / 4, 3), total: tot, gtdTotal: round(pro * 4 + years.reduce((a, y) => a + y.gtd, 0), 3), rookie: true, ntc: false, source: 'draft' };
  if (rnd === 1) c.fifthYearOption = 'available';
  return c;
}
function toPlayer(state: GameState, pr: Prospect, teamId: string, contract: Contract, draft: Player['draft']): Player {
  const sp = pr.name.indexOf(' ');
  const p: Player = {
    id: pr.id, name: pr.name, first: sp > 0 ? pr.name.slice(0, sp) : pr.name, last: sp > 0 ? pr.name.slice(sp + 1) : '', pos: pr.pos, team: teamId, status: 'A',
    bd: addDays(state.date, -Math.round(pr.age * 365.25)), age: pr.age, ht: pr.ht, wt: pr.wt, college: pr.school, exp: 0, jersey: null,
    ovr: pr.ovr, pot: pr.pot, attrs: { ...pr.attrs }, pers: { ...pr.pers }, draft, contract, morale: 70, stats: {}, yearsWithTeam: 0, acquired: draft?.round ? `Draft ${draft.year}` : `Undrafted ${draft?.year ?? ''}`.trim(),
  };
  if (pr.potAttrs) p.potAttrs = { ...pr.potAttrs };
  if (!pr.real) p.fictional = true;
  return p;
}
/**
 * Converts a drafted Prospect (prospect.drafted must be set; makePick/aiSelect do this and call it for you) into a Player on
 * his club: status 'A', exp 0, morale 70, draft info and a slotted rookie contract from draftHooks.rookieContract or the
 * fallback. Mutates state.players and writes a transaction. The Prospect record stays in state.prospects for the draft grades.
 */
export function signDraftPick(state: GameState, prospectId: string): Player | null {
  const pr = state.prospects[prospectId]; if (!pr?.drafted) return null;
  if (state.players[pr.id]) return state.players[pr.id];
  const year = state.draft?.season ?? nextDraftSeason(state);
  const contract = draftHooks.rookieContract?.(state, pr.drafted.pick, year) ?? slottedRookieContract(state, pr.drafted.pick, year);
  const p = toPlayer(state, pr, pr.drafted.team, contract, { year, round: pr.drafted.round, pick: pr.drafted.pick, team: pr.drafted.team });
  state.players[p.id] = p;
  state.transactions.push({ date: state.date, team: p.team, kind: 'draft', text: `The ${state.teams[p.team!].name} drafted ${p.pos} ${p.name} (${pr.school}) in round ${pr.drafted.round}, pick ${pr.drafted.pick}.`, pids: [p.id] });
  return p;
}

// ---------------------------------------------------------------------------------------------
// Picking
// ---------------------------------------------------------------------------------------------
function onClock(state: GameState): DraftPick | null { const d = state.draft; return d && !d.done ? d.order[d.current] ?? null : null; }
function doPick(state: GameState, pr: Prospect, note?: string): DraftLogEntry {
  const d = state.draft!; const k = d.order[d.current]; const n = k.pick ?? d.current + 1;
  pr.drafted = { team: k.owner, round: k.round, pick: n };
  k.used = pr.id;
  const twin = state.picks.find(o => o !== k && o.season === k.season && o.round === k.round && o.orig === k.orig && !!o.comp === !!k.comp && o.pick === k.pick && !o.used);
  if (twin) { twin.used = pr.id; twin.owner = k.owner; }
  const e: DraftLogEntry = { pick: n, round: k.round, team: k.owner, pid: pr.id }; if (note) e.note = note;
  d.log.push(e);
  signDraftPick(state, pr.id);
  for (const t of state.trades) if (t.status === 'pending' && [...t.give, ...t.get].some(a => a.t === 'pick' && a.season === k.season && a.round === k.round && a.orig === k.orig)) t.status = 'expired';
  d.current++;
  if (d.current >= d.order.length) d.done = true;
  invalidateValueCache(state);
  teamNeeds(state, k.owner);
  return e;
}
/**
 * The club on the clock (AI logic, whoever it is) makes its selection from its own board. Mutates the draft, the prospect, the
 * pick and creates the Player. Returns the log entry, or null when the draft is over or nobody is left.
 */
export function aiSelect(state: GameState): DraftLogEntry | null {
  const k = onClock(state); if (!k) return null;
  const board = rankedBoard(state, k.owner, k.round, 8);
  if (!board.length) {   // nobody eligible on this club's board: take the best remaining player of any kind
    const rest = Object.values(state.prospects).filter(availableProspect).sort((a, b) => (a.consensusRank ?? 999) - (b.consensusRank ?? 999));
    if (!rest.length) { state.draft!.done = true; return null; }
    return doPick(state, rest[0]);
  }
  let best = board[0], bs = -Infinity;
  for (const c of board) { const s = c.s + randNorm(state) * 0.5; if (s > bs) { bs = s; best = c; } }
  return doPick(state, best.p);
}
/** The user's selection. Fails (ok:false) unless the user's club is on the clock and the prospect is available. Mutates like aiSelect. */
export function makePick(state: GameState, prospectId: string): { ok: boolean; reason?: string; entry?: DraftLogEntry } {
  const k = onClock(state); if (!k) return { ok: false, reason: 'The draft is not in progress.' };
  if (k.owner !== state.userTeam) return { ok: false, reason: 'Your club is not on the clock.' };
  const pr = state.prospects[prospectId];
  if (!pr || !availableProspect(pr)) return { ok: false, reason: 'That player is not available.' };
  return { ok: true, entry: doPick(state, pr) };
}
/**
 * Picks for the user's club when it is on the clock: the highest available player on state.scouting.board (skipping the
 * do-not-draft list), else the best available by the user's scouting views (media grade where there is no view), with no
 * kicker, punter or long snapper before round 5. Returns the log entry or null when the user is not on the clock.
 */
export function autoDraftUserPick(state: GameState): DraftLogEntry | null {
  const k = onClock(state); if (!k || k.owner !== state.userTeam) return null;
  const dnd = new Set(state.scouting?.dnd ?? []);
  for (const id of state.scouting?.board ?? []) { const p = state.prospects[id]; if (p && availableProspect(p) && !dnd.has(id) && !(ST(p.pos) && k.round < 5)) return doPick(state, p, 'auto'); }
  let best: Prospect | null = null, bs = -Infinity;
  for (const id in state.prospects) {
    const p = state.prospects[id]; if (!availableProspect(p) || dnd.has(id) || (ST(p.pos) && k.round < 5)) continue;
    const v = state.scouting?.views?.[id]; const s = (v ? 0.5 * v.ovr + 0.5 * v.pot : p.mediaGrade + 5 - (p.consensusRank ?? 330) / 60) + (POS_VALUE[p.pos] - 0.45) * 7 - (ST(p.pos) ? 12 : 0);
    if (s > bs) { bs = s; best = p; }
  }
  if (!best) best = Object.values(state.prospects).find(availableProspect) ?? null;
  return best ? doPick(state, best, 'auto') : null;
}

// ---------------------------------------------------------------------------------------------
// Draft-day trades
// ---------------------------------------------------------------------------------------------
const wantMin = (round: number) => (round === 1 ? 2.2 : round <= 3 ? 1.6 : 1.2);
const asAsset = (k: DraftPick): TradeAsset => ({ t: 'pick', season: k.season, round: k.round, orig: k.orig });
/** How much a club wants to move up from its next pick (index j) to the current one: grade of its top player minus the grade it expects to be left with. */
function desire(state: GameState, teamId: string, round: number, gapPicks: number): number {
  const b = rankedBoard(state, teamId, round, gapPicks + 2); if (b.length < 2) return 0;
  return b[0].s - b[Math.min(b.length - 1, gapPicks)].s;
}
/** Smallest set of extra picks (one or two) from `team` that lifts `have` to at least `target` chart points; null when it cannot or would overpay badly. */
function sweetener(state: GameState, team: string, exclude: DraftPick, have: number, target: number): DraftPick[] | null {
  const d = state.draft!; const need = target - have;
  if (need <= 0) return [];
  const cands = state.picks.filter(k => k.owner === team && !k.used && !k.comp && k.season >= d.season && k.season <= d.season + 1 && !(k.season === exclude.season && k.round === exclude.round && k.orig === exclude.orig))
    .map(k => ({ k, v: pickValue(state, k) })).sort((a, b) => a.v - b.v);
  const one = cands.find(c => c.v >= need);
  if (one && have + one.v <= target * 1.22 + 15) return [one.k];
  const below = cands.filter(c => c.v < need).reverse();
  for (const a of below.slice(0, 3)) { const b = cands.find(c => c !== a && a.v + c.v >= need); if (b && have + a.v + b.v <= target * 1.2 + 15) return [a.k, b.k]; }
  return null;
}
function nextPickIndex(state: GameState, team: string, from: number, window: number): number {
  const d = state.draft!; for (let j = from; j < Math.min(d.order.length, from + window + 1); j++) if (d.order[j].owner === team && !d.order[j].used) return j;
  return -1;
}
/**
 * Draft-day offers to the user about the pick now on the clock. Creates 'pending' proposals in state.trades (they expire when
 * the pick is made) and returns them; accept one with trade.acceptProposal.
 * - User on the clock: up to two AI clubs that covet a player offer their next pick plus picks to move up, priced on the value chart.
 * - AI club on the clock that is not set on a player: it may offer its pick for the user's next pick plus a pick (at most once per round).
 */
export function aiDraftTradeOffers(state: GameState): TradeProposal[] {
  const k = onClock(state); const out: TradeProposal[] = []; if (!k || k.round > 5) return out;
  const d = state.draft!; const u = state.userTeam; const cur = d.current; const curVal = chartValue(state, k.pick ?? cur + 1);
  const win = k.round <= 2 ? 16 : 12;
  const push = (from: string, give: DraftPick[], get: DraftPick[], note: string) => {
    const pr: TradeProposal = { id: nextId(state, 'tr'), date: state.date, from, to: u, give: give.map(asAsset), get: get.map(asAsset), status: 'pending', respondBy: state.date, note };
    state.trades.push(pr); out.push(pr);
  };
  if (state.trades.some(t => t.status === 'pending' && [...t.give, ...t.get].some(a => a.t === 'pick' && a.season === k.season && a.round === k.round && a.orig === k.orig))) return out;
  if (k.owner === u) {
    const cands: { t: string; j: number; want: number }[] = [];
    for (const t in state.teams) {
      if (t === u) continue; const j = nextPickIndex(state, t, cur + 1, win); if (j < 0 || j - cur < 2) continue;
      const want = desire(state, t, k.round, j - cur); if (want >= wantMin(k.round)) cands.push({ t, j, want });
    }
    cands.sort((a, b) => b.want - a.want);
    for (const c of cands.slice(0, 2)) {
      const theirs = d.order[c.j]; const have = chartValue(state, theirs.pick ?? c.j + 1);
      const extra = sweetener(state, c.t, theirs, have, curVal * 1.03); if (!extra) continue;
      const target = rankedBoard(state, c.t, k.round, 1)[0]?.p;
      push(c.t, [theirs, ...extra], [k], `The ${state.teams[c.t].nick} want to move up${target ? ` and seem to have their eye on a ${target.pos}` : ''}.`);
    }
    return out;
  }
  const flag = `draftOffer_${d.season}_${k.round}`;
  if (state.flags[flag]) return out;
  const j = nextPickIndex(state, u, cur + 1, win); if (j < 0 || j - cur < 2) return out;
  if (desire(state, k.owner, k.round, j - cur) >= wantMin(k.round) + 0.8 || !chance(state, 0.35)) return out;
  const mine = d.order[j]; const have = chartValue(state, mine.pick ?? j + 1);
  const extra = sweetener(state, u, mine, have, curVal * 1.06); if (!extra || !extra.length) return out;
  state.flags[flag] = true;
  push(k.owner, [k], [mine, ...extra], `The ${state.teams[k.owner].nick} are on the clock and willing to move down.`);
  return out;
}
function aiAiDraftTrade(state: GameState): string | null {
  const k = onClock(state); if (!k) return null; const d = state.draft!; const cur = d.current; const u = state.userTeam;
  const p = (k.round === 1 ? 0.25 : k.round <= 3 ? 0.16 : 0.08) * clamp(state.settings?.tradeFrequency ?? 50, 0, 100) / 50;
  if (!chance(state, p)) return null;
  const win = k.round <= 2 ? 14 : 10; let best: { t: string; j: number; want: number } | null = null;
  const seen = new Set<string>();
  for (let j = cur + 3; j < Math.min(d.order.length, cur + win + 1); j++) {
    const t = d.order[j].owner; if (t === u || t === k.owner || seen.has(t)) continue; seen.add(t);
    if (nextPickIndex(state, t, cur + 1, j - cur - 2) >= 0) continue;
    const want = desire(state, t, k.round, j - cur) * (0.7 + (state.teams[t].gm?.tradeFreq ?? 50) / 160);
    if (want >= wantMin(k.round) + 0.2 && (!best || want > best.want)) best = { t, j, want };
  }
  if (!best || desire(state, k.owner, k.round, best.j - cur) > best.want * 0.8) return null;
  const theirs = d.order[best.j]; const curVal = chartValue(state, k.pick ?? cur + 1);
  const extra = sweetener(state, best.t, theirs, chartValue(state, theirs.pick ?? best.j + 1), curVal * 1.02); if (!extra) return null;
  const pr: TradeProposal = { id: nextId(state, 'tr'), date: state.date, from: best.t, to: k.owner, give: [theirs, ...extra].map(asAsset), get: [asAsset(k)], status: 'draft', note: 'Draft-day trade' };
  state.trades.push(pr);
  const r = executeTrade(state, pr);
  if (!r.ok) { pr.status = 'rejected'; return null; }
  return r.text;
}

/**
 * Moves the draft forward. Without options: one step (an AI selection; if the user is on the clock it waits, unless
 * settings.auto.draft is 'staff', in which case the staff picks). With untilUserPick: keeps going until the user is on the clock,
 * a draft-day offer for the user arrives (only when settings.simStops.trades is on) or the draft ends. AI clubs occasionally
 * trade up among themselves before a pick. When it stops on the user's pick it also returns any offers for that pick.
 * Returns the picks made, the reason it stopped, offers created and texts of AI trades.
 */
export function advanceDraft(state: GameState, opts: { untilUserPick?: boolean } = {}): AdvanceResult {
  const res: AdvanceResult = { picks: [], stopped: null, offers: [], trades: [] };
  const d = state.draft; if (!d || d.done) { res.stopped = 'done'; return res; }
  for (let guard = 0; guard < 400; guard++) {
    const k = onClock(state); if (!k) { res.stopped = 'done'; break; }
    if (k.owner === state.userTeam) {
      if (state.settings?.auto?.draft === 'staff') { const e = autoDraftUserPick(state); if (e) res.picks.push(e); }
      else { res.stopped = 'user'; res.offers.push(...aiDraftTradeOffers(state)); break; }
    } else {
      if (opts.untilUserPick && state.settings?.simStops?.trades && state.settings?.auto?.trades !== 'staff') {
        const offers = aiDraftTradeOffers(state);
        if (offers.length) { res.offers.push(...offers); res.stopped = 'offer'; break; }
      }
      const t = aiAiDraftTrade(state); if (t) res.trades.push(t);
      const e = aiSelect(state); if (e) { if (t) e.note = 'Pick acquired in a trade'; res.picks.push(e); }
    }
    if (state.draft!.done) { res.stopped = 'done'; break; }
    if (!opts.untilUserPick) break;
  }
  return res;
}

// ---------------------------------------------------------------------------------------------
// Undrafted free agents
// ---------------------------------------------------------------------------------------------
function udfaContract(state: GameState, year: number): Contract {
  const years: ContractYear[] = [0, 1, 2].map(i => ({ y: year + i, base: state.meta.minSalary?.[String(i)] ?? 0.885 + 0.1 * i, pro: 0, roster: 0, workout: 0, option: 0, gtd: 0, void: false }));
  const total = round(years.reduce((a, y) => a + y.base, 0), 3);
  return { signed: year, years, apy: round(total / 3, 3), total, gtdTotal: 0, rookie: true, ntc: false, source: 'udfa' };
}
const rosterCount = (state: GameState, t: string) => teamPlayers(state, t).filter(rostered).length;
/** Signs an undrafted prospect to a club (default: the user's) on a three-year minimum deal. Fails when the roster is at 90 or the player is gone. Mutates state.players, the prospect and state.transactions. */
export function signUdfa(state: GameState, prospectId: string, teamId = state.userTeam): { ok: boolean; reason?: string; player?: Player } {
  const pr = state.prospects[prospectId];
  if (!pr || !availableProspect(pr) || state.players[prospectId]) return { ok: false, reason: 'That player is no longer available.' };
  if (rosterCount(state, teamId) >= 90) return { ok: false, reason: 'Your roster is full.' };
  const year = state.draft?.season ?? nextDraftSeason(state);
  pr.drafted = { team: teamId, round: 0, pick: 0 };
  const p = toPlayer(state, pr, teamId, udfaContract(state, year), { year, round: null, pick: null, team: null });
  state.players[p.id] = p;
  state.transactions.push({ date: state.date, team: teamId, kind: 'udfa', text: `The ${state.teams[teamId].name} signed undrafted ${p.pos} ${p.name} (${pr.school}).`, pids: [p.id] });
  invalidateValueCache(state);
  return { ok: true, player: p };
}
/** Undrafted, unsigned prospects, best first by the media board. Pure. */
export function availableUdfas(state: GameState): string[] {
  return Object.values(state.prospects).filter(availableProspect).sort((a, b) => (a.consensusRank ?? 999) - (b.consensusRank ?? 999) || b.mediaGrade - a.mediaGrade).map(p => p.id);
}
/**
 * Undrafted free agency, in two calls. First call (after the draft): opens the market (state.draft.udfaOpen = true), AI clubs
 * sign about 60% of what they need to reach 90 players, and the remaining players are returned for the user to choose from
 * (signUdfa). Call again with final:true to close it: AI clubs fill the rest (low-rated camp bodies are generated when the class
 * runs out), the user's club is filled too when settings.auto.udfa is 'staff', and udfaOpen is set to false.
 * Returns the signings made in this call and the list still available.
 */
export function udfaPhase(state: GameState, opts: { final?: boolean } = {}): { signed: { team: string; pid: string }[]; available: string[] } {
  const d = state.draft; const signed: { team: string; pid: string }[] = [];
  if (!d) return { signed, available: [] };
  const final = !!opts.final || d.udfaOpen === false;
  const teams = shuffle(state, Object.keys(state.teams).filter(t => t !== state.userTeam || (final && state.settings?.auto?.udfa === 'staff')));
  const quota: Record<string, number> = {};
  for (const t of teams) { const need = Math.max(0, 90 - rosterCount(state, t)); quota[t] = final ? need : Math.ceil(need * 0.6); teamNeeds(state, t); }
  const pool = new Set(availableUdfas(state));
  for (let pass = 0; pass < 20; pass++) {
    let any = false;
    for (const t of teams) {
      if (quota[t] <= 0) continue;
      let best: Prospect | null = null, bs = -Infinity;
      for (const id of pool) {
        const p = state.prospects[id]; const v = teamView(state, t, p); const need = state.teams[t].needs?.[p.pos] ?? 50;
        if (ST(p.pos) && teamPlayers(state, t).filter(x => x.pos === p.pos && rostered(x)).length >= 2) continue;
        const s = 0.5 * v.ovr + 0.5 * v.pot + (need - 50) / 50 * 4 - Math.max(0, p.medical - 60) * 0.1 - (ST(p.pos) ? 8 : 0);
        if (s > bs) { bs = s; best = p; }
      }
      if (!best) {
        if (!final) continue;
        const needs = state.teams[t].needs ?? {}; const pos = weighted(state, ALL_POS.filter(p => !ST(p) && p !== 'FB'), p => 10 + (needs[p] ?? 50));
        best = generateFiller(state, d.season, pos, 50 + rand(state) * 8);
      }
      pool.delete(best.id);
      if (signUdfa(state, best.id, t).ok) { signed.push({ team: t, pid: best.id }); quota[t]--; any = true; }
    }
    if (!any) break;
  }
  d.udfaOpen = !final;
  return { signed, available: availableUdfas(state) };
}

// ---------------------------------------------------------------------------------------------
// Grades
// ---------------------------------------------------------------------------------------------
const GRADES: [number, string][] = [[1.5, 'A+'], [1.0, 'A'], [0.6, 'A-'], [0.3, 'B+'], [0, 'B'], [-0.3, 'B-'], [-0.6, 'C+'], [-1.0, 'C'], [-1.3, 'C-'], [-1.8, 'D'], [-Infinity, 'F']];
/**
 * Media grades for the finished (or running) draft: a letter (A+ to F) and one sentence per club, comparing each pick with the
 * consensus board (steals and reaches, weighted by how valuable the pick was) and with the club's needs when the draft began.
 * Writes state.draft.grades and returns it.
 */
export function draftGrades(state: GameState): Record<string, { grade: string; text: string }> {
  const d = state.draft as DraftStateX | null; const out: Record<string, { grade: string; text: string }> = {};
  if (!d) return out;
  const per: Record<string, { num: number; den: number; best?: { e: DraftLogEntry; x: number }; worst?: { e: DraftLogEntry; x: number }; need?: DraftLogEntry }> = {};
  for (const t in state.teams) per[t] = { num: 0, den: 0 };
  for (const e of d.log) {
    const p = state.prospects[e.pid]; const t = per[e.team]; if (!p || !t) continue;
    const r = p.consensusRank ?? 300; const x = clamp((e.pick - r) / (8 + e.pick * 0.3), -2.5, 2.5);
    const w = chartValue(state, e.pick) / chartValue(state, 1) + 0.05;
    const need = d.needsAtStart?.[e.team]?.[p.pos] ?? 50; const nb = need >= 62 ? 0.35 : need <= 35 ? -0.25 : 0;
    t.num += w * (x + nb); t.den += w;
    if (!t.best || x * w > t.best.x) t.best = { e, x: x * w };
    if (!t.worst || x * w < t.worst.x) t.worst = { e, x: x * w };
    if (need >= 62 && !t.need && e.round <= 3) t.need = e;
  }
  const ids = Object.keys(per); const scores = ids.filter(t => per[t].den > 0).map(t => per[t].num / per[t].den);
  const mean = scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length); const sd = Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, scores.length)) || 1;
  const nm = (e: DraftLogEntry) => { const p = state.prospects[e.pid]; return `${p.pos} ${p.name}`; };
  for (const t of ids) {
    const s = per[t];
    if (!s.den) { out[t] = { grade: 'C', text: 'Had no picks to work with, so there is little to judge.' }; continue; }
    const z = (s.num / s.den - mean) / sd; const grade = GRADES.find(g => z >= g[0])![1];
    let text: string;
    const steal = s.best && s.best.x > 0.08 ? s.best.e : null, reach = s.worst && s.worst.x < -0.08 ? s.worst.e : null;
    if (z >= 0.3) text = steal ? `Landing ${nm(steal)} at pick ${steal.pick} was good value against the consensus board${s.need ? `, and ${nm(s.need)} fills a real need` : ''}.` : `A steady class that stayed close to the consensus board${s.need ? ` and addressed a need with ${nm(s.need)}` : ''}.`;
    else if (z <= -0.3) text = reach ? `Taking ${nm(reach)} at pick ${reach.pick} was earlier than the consensus board had him${s.need ? ', though it did address a need' : ' and it did not address the biggest holes'}.` : 'Value was hard to find in this class and the needs were left mostly untouched.';
    else text = steal && reach ? `${nm(steal)} at pick ${steal.pick} was a nice find, but ${nm(reach)} went earlier than expected.` : s.need ? `A by-the-board class that helped at ${state.prospects[s.need.pid].pos}.` : 'Picks landed about where the consensus board expected.';
    out[t] = { grade, text };
  }
  d.grades = out;
  return out;
}
/** Removes the finished class from state.prospects (call after undrafted free agency). Mutates state.prospects. */
export function clearDraftClass(state: GameState) {
  for (const id in state.prospects) { const p = state.prospects[id]; if (p.drafted || p.declared !== false) delete state.prospects[id]; }
}
