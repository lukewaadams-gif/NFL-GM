// Trade engine: evaluation, negotiation helpers, execution and AI trade activity.
import type { GameState, TradeAsset, TradeProposal, Player, DraftPick, Pos } from './types';
import { rand, chance, weighted, nextId, hashNorm, hash01 } from './rng';
import { addDays, daysBetween, leagueYear, clamp, fmtMoney } from './util';
import { schemeOvr, calcOvr, POS_VALUE } from './ratings';
import {
  playerValue, pickValue, assetValue, packageValue, describeAsset, findPick, setPickOwner, teamPlayers, teamNeeds, teamStrategy,
  teamCapSpace, acquiredCapCost, STARTERS, nextDraftSeason, invalidateValueCache,
} from './value';

/**
 * Hooks the integrator sets so cap accounting stays in cap.ts.
 * onTrade is called once per traded player after he has moved (paidDown = $M of this year's salary the old club keeps).
 * onRelease is called when an AI club has to release a player to fit an incoming one.
 */
export const capHooks: {
  onTrade?: (state: GameState, pid: string, fromTeam: string, toTeam: string, paidDown: number) => void;
  onRelease?: (state: GameState, pid: string, team: string) => void;
} = {};

export interface TradeEval {
  team: string;               // whose point of view
  giveValue: number;          // what this club gives, as it values it (chart points)
  getValue: number;           // what this club gets, as it values it
  required: number;           // getValue it needs to say yes
  ratio: number;              // getValue / required
  acceptable: boolean;        // legal and enough value
  legal: boolean; blockers: string[];
  reaction: string;           // the GM's answer in plain words
  give: { asset: TradeAsset; value: number }[]; get: { asset: TradeAsset; value: number }[];
}
export interface TradeAlternative { add: TradeAsset[]; by: string; proposal: TradeProposal; text: string }
export interface MakeItWork { status: 'fair' | 'ask' | 'offer' | 'impossible' | 'blocked'; text: string; alternatives: TradeAlternative[] }
export interface ShopOffer { team: string; offer: TradeProposal | null; userValue: number; text: string }
export interface TradeResult { ok: boolean; reasons: string[]; text: string }

const inSeason = (s: GameState) => s.phase === 'REGULAR' || s.phase === 'PLAYOFFS';
const rostered = (p: Player) => p.status === 'A' || p.status === 'PS' || p.status === 'IR' || p.status === 'PUP' || p.status === 'SUSP';
const teamName = (s: GameState, id: string) => s.teams[id]?.name ?? id;
const sameAsset = (a: TradeAsset, b: TradeAsset) => (a.t === 'player' && b.t === 'player' ? a.pid === b.pid : a.t === 'pick' && b.t === 'pick' && a.season === b.season && a.round === b.round && a.orig === b.orig);
const an = (x: string) => (/^\d/.test(x) ? 'a ' + x : x);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

/** Date of the trade deadline for the current season (from the calendar when it has one, else early November). */
export function tradeDeadline(state: GameState): string {
  const ev = state.calendar.find(e => /deadline/i.test(e.key + ' ' + e.label) && /trade/i.test(e.key + ' ' + e.label) && e.date >= `${state.season}-09-01` && e.date <= `${state.season}-12-31`);
  return ev?.date ?? `${state.season}-11-03`;
}
/** True when trades are allowed today: closed from the deadline until the new league year starts. */
export function tradeWindowOpen(state: GameState): boolean {
  if (state.flags?.tradeDeadlinePassed === true && leagueYear(state.date) === state.season) return false;
  return !(leagueYear(state.date) === state.season && state.date > tradeDeadline(state));
}

/** Would a player with a no-trade clause agree to go to `toTeam`? Deterministic: unhappy players and moves to contenders get a yes. */
export function wouldWaiveNoTrade(state: GameState, pid: string, toTeam: string): boolean {
  const p = state.players[pid]; if (!p?.contract?.ntc) return true;
  if (p.tradeRequest) return true;
  const dest = state.teams[toTeam]?.strategy ?? teamStrategy(state, toTeam);
  const cur = p.team ? (state.teams[p.team]?.strategy ?? teamStrategy(state, p.team)) : 'neutral';
  const score = (50 - p.morale) + (dest === 'contend' ? 20 : dest === 'rebuild' ? -25 : 0) - (cur === 'contend' ? 15 : 0)
    + ((p.pers?.winner ?? 50) - 50) * 0.3 * (dest === 'contend' ? 1 : -0.5) - ((p.pers?.loyalty ?? 50) - 50) * 0.4 + (hash01(pid, toTeam, 'ntc') - 0.5) * 20;
  return score > 0;
}

function capDelta(state: GameState, gives: TradeAsset[], gets: TradeAsset[]): number {   // + = more cap used
  let d = 0;
  for (const a of gets) if (a.t === 'player') d += Math.max(0, acquiredCapCost(state, a.pid) - (a.paidDown || 0));
  for (const a of gives) if (a.t === 'player') d -= Math.max(0, acquiredCapCost(state, a.pid) - (a.paidDown || 0));
  return d;
}

/**
 * Reasons a proposal cannot go through as written (empty = legal): ownership, trade window, practice-squad players,
 * no-trade clauses the player will not waive, cap room, and roster size for the user's club. Pure.
 */
export function tradeBlockers(state: GameState, pr: TradeProposal): string[] {
  const out: string[] = [];
  const A = pr.from, B = pr.to;
  if (!state.teams[A] || !state.teams[B] || A === B) return ['The two clubs in the deal are not valid.'];
  if (!pr.give.length && !pr.get.length) return ['There is nothing in the deal.'];
  if (!tradeWindowOpen(state)) out.push('The trade deadline has passed. Deals can be made again when the new league year opens.');
  const seen: TradeAsset[] = [];
  const side = (assets: TradeAsset[], giver: string, taker: string) => {
    for (const a of assets) {
      if (seen.some(x => sameAsset(x, a))) { out.push('An asset is listed twice.'); continue; }
      seen.push(a);
      if (a.t === 'player') {
        const p = state.players[a.pid];
        if (!p || p.team !== giver || !rostered(p)) { out.push(`${p?.name ?? 'A player'} is not on the ${teamName(state, giver)} roster.`); continue; }
        if (p.status === 'PS') out.push(`${p.name} is on the practice squad and cannot be traded.`);
        if (p.contract?.ntc && !wouldWaiveNoTrade(state, a.pid, taker)) out.push(`${p.name} has a no-trade clause and will not waive it to join the ${teamName(state, taker)}.`);
      } else {
        const k = findPick(state, a.season, a.round, a.orig, giver);
        if (!k) out.push(`The ${teamName(state, giver)} do not own the ${describeAsset(state, { t: 'pick', season: a.season, round: a.round, orig: a.orig })}.`);
        if (a.swapWith && !findPick(state, a.swapWith.season, a.swapWith.round, a.swapWith.orig, taker)) out.push(`The ${teamName(state, taker)} do not own the pick named in the swap.`);
      }
    }
  };
  side(pr.give, A, B); side(pr.get, B, A);
  for (const [t, gives, gets] of [[A, pr.give, pr.get], [B, pr.get, pr.give]] as [string, TradeAsset[], TradeAsset[]][]) {
    const d = capDelta(state, gives, gets);
    if (d > 0.005 && teamCapSpace(state, t) - d < 0) out.push(`The ${teamName(state, t)} do not have the cap room to take on the incoming salary.`);
    if (t === state.userTeam) {
      const inn = gets.filter(a => a.t === 'player').length, outn = gives.filter(a => a.t === 'player').length;
      if (inn > outn) {
        const roster = teamPlayers(state, t);
        const over = inSeason(state) ? roster.filter(p => p.status === 'A').length + inn - outn > 53 : roster.filter(rostered).length + inn - outn > 90;
        if (over) out.push(`The ${teamName(state, t)} would be over the roster limit and must clear a spot first.`);
      }
    }
  }
  return out;
}

function sides(pr: TradeProposal, team: string): { give: TradeAsset[]; get: TradeAsset[]; other: string } {
  return team === pr.from ? { give: pr.give, get: pr.get, other: pr.to } : { give: pr.get, get: pr.give, other: pr.from };
}
/** Extra share of value an AI club demands before it says yes (from settings.tradeDifficulty; about 8% at the default 50). */
export function tradeMargin(state: GameState): number { return -0.08 + 0.33 * clamp(state.settings?.tradeDifficulty ?? 50, 0, 100) / 100; }

/**
 * Evaluates a proposal from one club's point of view. Pure.
 * Each side is totalled as `perspectiveTeam` values it (its own need, scheme, strategy, GM lean and settings.aiFavor).
 * An AI club says yes when the deal is legal and what it gets beats what it gives by the margin set by settings.tradeDifficulty;
 * the user's own club is shown with no margin. `opts.margin` overrides the margin (used for AI-to-AI deals).
 */
export function evaluateTrade(state: GameState, pr: TradeProposal, perspectiveTeam: string, opts: { margin?: number } = {}): TradeEval {
  const s = sides(pr, perspectiveTeam);
  const give = s.give.map(a => ({ asset: a, value: assetValue(state, a, perspectiveTeam, true) }));
  const get = s.get.map(a => ({ asset: a, value: assetValue(state, a, perspectiveTeam, false) }));
  const giveValue = packageValue(give.map(x => x.value)), getValue = packageValue(get.map(x => x.value));
  const ai = perspectiveTeam !== state.userTeam;
  const m = opts.margin ?? (ai ? tradeMargin(state) : 0);
  const required = Math.round(giveValue >= 0 ? giveValue * (1 + m) + (ai ? 15 : 0) : giveValue * (1 - m) + (ai ? 15 : 0));
  const blockers = tradeBlockers(state, pr);
  const legal = blockers.length === 0;
  const ok = getValue >= required;
  const ratio = required > 0 ? getValue / required : ok ? 2 : 0;
  let reaction: string;
  if (!legal) reaction = 'We cannot do this as it stands. ' + blockers[0];
  else if (ok) reaction = ratio >= 1.5 ? 'This works very well for us. Let\'s finalize the deal.' : 'Let\'s finalize the deal.';
  else if (getValue <= 0) reaction = 'There is nothing here that interests us.';
  else if (ratio >= 0.9) reaction = 'Add a bit more to your offer and we may be able to do business.';
  else if (ratio >= 0.7) reaction = 'We are interested, but you are still short of what we would need.';
  else if (ratio >= 0.45) reaction = 'That is not close. You would have to add a significant piece.';
  else reaction = 'We would not do this even if you doubled it.';
  return { team: perspectiveTeam, giveValue, getValue, required, ratio, acceptable: legal && ok, legal, blockers, reaction, give, get };
}

function clone(pr: TradeProposal): TradeProposal { return JSON.parse(JSON.stringify(pr)); }
function withAdded(pr: TradeProposal, giver: string, add: TradeAsset[]): TradeProposal {
  const c = clone(pr); (giver === c.from ? c.give : c.get).push(...add); return c;
}
/** Everything a club could put in a deal that is not already in `pr`: active/IR players and unused picks of the next three drafts. */
export function tradeableAssets(state: GameState, teamId: string, pr?: TradeProposal): TradeAsset[] {
  const used = pr ? [...pr.give, ...pr.get] : [];
  const out: TradeAsset[] = [];
  for (const p of teamPlayers(state, teamId)) if (p.status === 'A' || p.status === 'IR') { const a: TradeAsset = { t: 'player', pid: p.id }; if (!used.some(u => sameAsset(u, a))) out.push(a); }
  const next = nextDraftSeason(state);
  for (const k of state.picks) {
    if (k.owner !== teamId || k.used || k.season > next + 2 || k.season < next) continue;
    const a: TradeAsset = { t: 'pick', season: k.season, round: k.round, orig: k.orig };
    if (!used.some(u => sameAsset(u, a)) && !out.some(u => sameAsset(u, a))) out.push(a);
  }
  return out;
}
const aiSideOf = (state: GameState, pr: TradeProposal) => (pr.from === state.userTeam ? pr.to : pr.to === state.userTeam ? pr.from : pr.to);

/**
 * Finds what would turn a proposal into a deal. Pure (returns new proposal objects; nothing is stored).
 * If the AI club wants more: one or two specific assets from the other side, the smallest that close the gap, preferring picks
 * and positions it needs. If the other side is overpaying: what the AI club would add. `alternatives[0]` is its first choice.
 */
export function makeItWork(state: GameState, pr: TradeProposal): MakeItWork {
  const ai = aiSideOf(state, pr); const other = ai === pr.from ? pr.to : pr.from;
  const ev = evaluateTrade(state, pr, ai);
  if (!ev.legal) return { status: 'blocked', text: ev.reaction, alternatives: [] };
  const good = (p2: TradeProposal) => evaluateTrade(state, p2, ai).acceptable;
  const mk = (giver: string, add: TradeAsset[], text: string): TradeAlternative => ({ add, by: giver, proposal: withAdded(pr, giver, add), text });
  if (!ev.acceptable) {
    const gap = ev.required - ev.getValue;
    const needs = state.teams[ai].needs ?? teamNeeds(state, ai);
    const cands = tradeableAssets(state, other, pr).map(a => {
      const v = assetValue(state, a, ai, false);
      const pref = a.t === 'pick' || (needs[state.players[a.pid]?.pos as Pos] ?? 50) >= 60;
      return { a, v, pref };
    }).filter(c => c.v > 0).sort((x, y) => x.v - y.v);
    const singles: typeof cands = [];
    for (const c of cands) {
      if (c.v < gap * 0.8) continue;
      if (singles.length && (c.v > singles[0].v * 1.35 + 40 || singles.length >= 10)) break;
      if (good(withAdded(pr, other, [c.a]))) singles.push(c);
    }
    const alts: TradeAlternative[] = [];
    const say = (as: TradeAsset[]) => `We would need you to add ${list(as.map(a => an(describeAsset(state, a, other))))}.`;
    if (singles.length) {
      const first = singles.slice().sort((x, y) => (x.v - (x.pref ? singles[0].v * 0.2 : 0)) - (y.v - (y.pref ? singles[0].v * 0.2 : 0)))[0];
      const picks = [first, singles.find(c => c.a.t === 'pick'), singles.find(c => c.a.t === 'player')];
      for (const c of picks) if (c && !alts.some(x => sameAsset(x.add[0], c.a))) alts.push(mk(other, [c.a], say([c.a])));
    } else {
      const bigs = cands.filter(c => c.v < gap).reverse().slice(0, 5);
      for (const b of bigs) {
        const base = withAdded(pr, other, [b.a]);
        if (good(base)) { alts.push(mk(other, [b.a], say([b.a]))); continue; }
        const second = cands.find(c => c !== b && good(withAdded(base, other, [c.a])));
        if (second) alts.push(mk(other, [b.a, second.a], say([b.a, second.a])));
        if (alts.length >= 2) break;
      }
    }
    if (!alts.length) return { status: 'impossible', text: 'There is no way for us to get to a deal built around these pieces.', alternatives: [] };
    return { status: 'ask', text: alts[0].text, alternatives: alts };
  }
  const excess = ev.getValue - ev.required;
  if (excess > Math.max(80, 0.15 * Math.abs(ev.required))) {
    const cands = tradeableAssets(state, ai, pr).map(a => ({ a, v: assetValue(state, a, ai, true), u: assetValue(state, a, other, false) }))
      .filter(c => c.v > 0 && c.v <= excess && c.u > 0).sort((x, y) => y.v - x.v);
    const okc: typeof cands = [];
    for (const c of cands) { if (okc.length >= 8) break; if (good(withAdded(pr, ai, [c.a]))) okc.push(c); }
    const alts: TradeAlternative[] = [];
    const bestPick = okc.find(c => c.a.t === 'pick');
    const bestPlayer = okc.filter(c => c.a.t === 'player').sort((x, y) => y.u - x.u)[0];
    for (const c of [bestPick, bestPlayer]) if (c) alts.push(mk(ai, [c.a], `You are giving us more than we need. We can add ${an(describeAsset(state, c.a, ai))}.`));
    if (alts.length) return { status: 'offer', text: alts[0].text, alternatives: alts };
  }
  return { status: 'fair', text: ev.reaction, alternatives: [] };
}

export interface ShopFilters { positions?: Pos[]; minAge?: number; maxAge?: number; tier?: 'rookie' | 'starter' | 'veteran' }
function isStarter(state: GameState, p: Player): boolean {
  if (!p.team) return false; const team = state.teams[p.team]; const n = Math.max(1, STARTERS[p.pos]);
  const better = teamPlayers(state, p.team).filter(q => q.pos === p.pos && q.id !== p.id && q.status === 'A' && schemeOvr(q, team) > schemeOvr(p, team)).length;
  return better < n;
}
function matchFilters(state: GameState, p: Player, f: ShopFilters): boolean {
  if (f.positions?.length && !f.positions.includes(p.pos)) return false;
  if (f.minAge != null && p.age < f.minAge) return false;
  if (f.maxAge != null && p.age > f.maxAge) return false;
  if (f.tier === 'rookie' && !(p.exp <= 3 && p.age <= 25.5)) return false;
  if (f.tier === 'veteran' && p.exp < 5) return false;
  if (f.tier === 'starter' && !(p.ovr >= 74 && isStarter(state, p))) return false;
  return true;
}

/**
 * Shops one or two assets around the league. For every other club returns its best real offer (a proposal from that club that it
 * would accept as written) or null. Sorted best first by the asking club's own valuation. Offers are not stored: pass one to
 * executeTrade to take it. Mutates state.shopsToday (limit 5 per day; returns ok:false when the limit is reached).
 */
export function shopAsset(state: GameState, teamId: string, assets: TradeAsset[], want: 'player' | 'picks' | 'either' = 'either', filters: ShopFilters = {}):
  { ok: boolean; reason?: string; offers: ShopOffer[] } {
  if ((state.shopsToday || 0) >= 5) return { ok: false, reason: 'Your staff has already made its calls for today. Try again tomorrow.', offers: [] };
  if (!assets.length || assets.length > 2) return { ok: false, reason: 'Pick one or two assets to shop.', offers: [] };
  if (!tradeWindowOpen(state)) return { ok: false, reason: 'The trade deadline has passed.', offers: [] };
  state.shopsToday = (state.shopsToday || 0) + 1;
  for (const a of assets) if (a.t === 'player' && state.players[a.pid]) state.players[a.pid].shopped = true;
  const offers: ShopOffer[] = [];
  const m = tradeMargin(state);
  for (const b of Object.keys(state.teams)) {
    if (b === teamId) continue;
    const base: TradeProposal = { id: nextId(state, 'tr'), date: state.date, from: b, to: teamId, give: [], get: assets.map(a => ({ ...a })), status: 'draft' };
    const V = packageValue(assets.map(a => assetValue(state, a, b, false)));
    const budget = (V - 15) / (1 + Math.max(m, -0.05));
    const none = (text: string) => offers.push({ team: b, offer: null, userValue: 0, text });
    const cold = assets.every(a => a.t === 'player' && (state.teams[b].needs ?? teamNeeds(state, b))[state.players[a.pid]?.pos as Pos]! < 38);
    if (budget < 25 || cold) { none('Not interested.'); continue; }
    const mine = tradeableAssets(state, b).map(a => ({ a, v: assetValue(state, a, b, true), u: assetValue(state, a, teamId, false) })).filter(c => c.v > 0 && c.u > 0);
    const build = (kind: 'player' | 'picks'): { give: TradeAsset[]; u: number } | null => {
      const give: TradeAsset[] = []; let left = budget, u = 0;
      const fits = (c: { a: TradeAsset; v: number }) => c.v <= left && !give.some(g => sameAsset(g, c.a)) && evaluateTrade(state, { ...base, give: [...give, c.a] }, b).acceptable;
      if (kind === 'player') {
        const pl = mine.filter(c => c.a.t === 'player' && state.players[(c.a as any).pid].status === 'A' && matchFilters(state, state.players[(c.a as any).pid], filters))
          .sort((x, y) => y.u - x.u).find(fits);
        if (!pl) return null;
        give.push(pl.a); left -= pl.v; u += pl.u;
      }
      const picks = mine.filter(c => c.a.t === 'pick').sort((x, y) => y.v - x.v);
      for (let i = 0; i < (kind === 'player' ? 1 : 3); i++) {
        const k = picks.find(fits); if (!k) break;
        give.push(k.a); left -= k.v * (1 + 0.08 * give.length); u += k.u;
      }
      return give.length ? { give, u } : null;
    };
    const opts = (want === 'either' ? ['player', 'picks'] : [want]) as ('player' | 'picks')[];
    let best: { give: TradeAsset[]; u: number } | null = null;
    for (const k of opts) { const o = build(k); if (o && (!best || o.u > best.u)) best = o; }
    if (!best) { none(want === 'player' ? 'They have no player to offer that fits what you asked for.' : 'They could not put together an offer.'); continue; }
    const offer = { ...base, give: best.give, note: 'Offer in response to your call.' };
    offers.push({ team: b, offer, userValue: packageValue(best.give.map(a => assetValue(state, a, teamId, false))), text: `The ${teamName(state, b)} offer ${list(best.give.map(a => an(describeAsset(state, a, b))))}.` });
  }
  offers.sort((x, y) => y.userValue - x.userValue);
  return { ok: true, offers };
}

/**
 * Stores a proposal (state.trades) as 'pending'; the other club answers the next morning in respondToProposals.
 * Returns ok:false with reasons, and stores nothing, when the deal is not legal.
 */
export function submitProposal(state: GameState, pr: TradeProposal): { ok: boolean; reasons: string[]; proposal?: TradeProposal } {
  const reasons = tradeBlockers(state, pr);
  if (reasons.length) return { ok: false, reasons };
  if (!pr.id) pr.id = nextId(state, 'tr');
  pr.status = 'pending'; pr.date = state.date; pr.byUser = pr.from === state.userTeam; pr.respondBy = addDays(state.date, pr.byUser ? 1 : 2);
  const i = state.trades.findIndex(t => t.id === pr.id);
  if (i >= 0) state.trades[i] = pr; else state.trades.push(pr);
  return { ok: true, reasons: [], proposal: pr };
}

function describeTrade(state: GameState, pr: TradeProposal): string {
  const g = pr.give.map(a => an(describeAsset(state, a, pr.from))), r = pr.get.map(a => an(describeAsset(state, a, pr.to)));
  if (!r.length) return `The ${teamName(state, pr.from)} sent ${list(g)} to the ${teamName(state, pr.to)}.`;
  if (!g.length) return `The ${teamName(state, pr.to)} sent ${list(r)} to the ${teamName(state, pr.from)}.`;
  return `The ${teamName(state, pr.from)} traded ${list(g)} to the ${teamName(state, pr.to)} for ${list(r)}.`;
}
function stripDepth(state: GameState, teamId: string, pid: string) {
  const d = state.teams[teamId]?.depth; if (!d) return;
  for (const slot in d) if (d[slot]?.includes(pid)) d[slot] = d[slot].filter(x => x !== pid);
}

/**
 * Carries out a trade. Mutates state: players change team (depth-chart entries cleared, yearsWithTeam reset, block/request flags
 * cleared), picks change owner (conditions are stored on the pick, swaps exchange both picks), capHooks.onTrade is called per
 * player, an AI club over its roster limit releases its least valuable players, the deal is logged to state.tradeLog,
 * state.transactions and state.news, the proposal is marked 'accepted' and other open proposals using the same assets expire.
 * Refuses (ok:false, nothing changed) when tradeBlockers finds a problem, e.g. a no-trade clause the player will not waive.
 */
export function executeTrade(state: GameState, pr: TradeProposal): TradeResult {
  const reasons = tradeBlockers(state, pr);
  if (reasons.length) return { ok: false, reasons, text: reasons[0] };
  const text = describeTrade(state, pr);
  const pids: string[] = [];
  const countOf = (t: string) => { const r = teamPlayers(state, t); return (inSeason(state) ? r.filter(p => p.status === 'A') : r.filter(rostered)).length; };
  const before: Record<string, number> = { [pr.from]: countOf(pr.from), [pr.to]: countOf(pr.to) };
  const move = (assets: TradeAsset[], from: string, to: string) => {
    for (const a of assets) {
      if (a.t === 'player') {
        const p = state.players[a.pid];
        stripDepth(state, from, p.id);
        p.team = to; p.yearsWithTeam = 0; p.acquired = `Trade from ${from}, ${state.date}` + (a.paidDown ? ` (${from} pays ${fmtMoney(a.paidDown)} of this year's salary)` : '');
        p.onBlock = false; p.shopped = false; p.tradeRequest = false; p.jersey = p.jersey ?? null;
        pids.push(p.id);
        capHooks.onTrade?.(state, p.id, from, to, a.paidDown || 0);
      } else {
        const k = findPick(state, a.season, a.round, a.orig, from)!;
        const other = a.swapWith ? findPick(state, a.swapWith.season, a.swapWith.round, a.swapWith.orig, to) : undefined;
        if (a.condition) { k.condition = { ...a.condition }; const twin = state.draft?.order.find(o => o !== k && o.season === k.season && o.round === k.round && o.orig === k.orig && !o.used); if (twin) twin.condition = { ...a.condition }; }
        setPickOwner(state, k, to);
        if (other) setPickOwner(state, other, from);
      }
    }
  };
  move(pr.give, pr.from, pr.to); move(pr.get, pr.to, pr.from);
  pr.status = 'accepted';
  state.tradeLog.push({ date: state.date, teams: [pr.from, pr.to], text });
  for (const t of [pr.from, pr.to]) state.transactions.push({ date: state.date, team: t, kind: 'trade', text, pids });
  const star = pids.map(id => state.players[id]).sort((a, b) => b.ovr - a.ovr)[0];
  state.news.push({ id: nextId(state, 'news'), date: state.date, team: pr.from, tags: ['trade', pr.from, pr.to],
    headline: star ? `${star.name} traded to the ${state.teams[star.team!].nick}` : `${state.teams[pr.from].nick} and ${state.teams[pr.to].nick} swap draft picks`, body: text });
  invalidateValueCache(state);
  for (const t of [pr.from, pr.to]) {
    if (t !== state.userTeam) {
      const limit = Math.max(inSeason(state) ? 53 : 90, before[t]);
      for (let guard = 0; guard < 6; guard++) {
        const roster = teamPlayers(state, t);
        const counted = inSeason(state) ? roster.filter(p => p.status === 'A') : roster.filter(rostered);
        if (counted.length <= limit) break;
        const cut = counted.filter(p => !pids.includes(p.id)).sort((a, b) => playerValue(state, a.id, t, { own: true }) - playerValue(state, b.id, t, { own: true }))[0];
        if (!cut) break;
        if (capHooks.onRelease) capHooks.onRelease(state, cut.id, t);   // the integrator's release applies cap effects, waivers and the log entry
        else { stripDepth(state, t, cut.id); cut.team = null; cut.status = 'FA'; cut.contract = undefined; state.transactions.push({ date: state.date, team: t, kind: 'release', text: `The ${teamName(state, t)} released ${cut.pos} ${cut.name}.`, pids: [cut.id] }); }
        if (cut.team === t) break;
        invalidateValueCache(state);
      }
    }
    teamNeeds(state, t);
  }
  const moved = [...pr.give, ...pr.get];
  for (const o of state.trades) if (o !== pr && o.id !== pr.id && (o.status === 'pending' || o.status === 'draft') && [...o.give, ...o.get].some(a => moved.some(mv => sameAsset(a, mv)))) o.status = 'expired';
  return { ok: true, reasons: [], text };
}

/**
 * Settles conditional picks of a draft season once the previous season is over (call before building the draft order).
 * A met condition with upgradeRound exchanges the pick for the original club's pick in that round; an unmet condition with
 * voidIfNot returns the pick. Mutates pick ownership and writes transactions. Returns the texts written.
 */
export function resolvePickConditions(state: GameState, season: number): string[] {
  const out: string[] = [];
  for (const k of state.picks) {
    const c = k.condition; if (!c || k.used || k.season !== season) continue;
    const pl = c.playerId ? state.players[c.playerId] : undefined; const yr = season - 1;
    let met = false;
    if (c.kind === 'snaps') met = !!pl && (pl.stats?.[String(yr)]?.snaps ?? 0) >= c.threshold;
    else if (c.kind === 'probowl') met = state.awards.some(a => a.season === yr && a.pid === c.playerId && /pro bowl|all-pro/i.test(a.name));
    else { const t = pl?.team ?? k.owner; met = state.history.some(h => h.team === t && h.season === yr && h.playoff != null); }
    let text = '';
    if (met && c.upgradeRound && c.upgradeRound !== k.round) {
      const better = findPick(state, season, c.upgradeRound, k.orig, k.orig);
      if (better) { const owner = k.owner; setPickOwner(state, better, owner); setPickOwner(state, k, k.orig); text = `Condition met (${c.text}): the ${teamName(state, owner)} receive the ${teamName(state, k.orig)} pick in round ${c.upgradeRound} instead of round ${k.round}.`; delete better.condition; }
    } else if (!met && c.voidIfNot) { const owner = k.owner; setPickOwner(state, k, k.orig); text = `Condition not met (${c.text}): the round ${k.round} pick stays with the ${teamName(state, k.orig)} instead of going to the ${teamName(state, owner)}.`; }
    delete k.condition;
    if (text) { out.push(text); state.transactions.push({ date: state.date, team: k.orig, kind: 'trade', text }); }
  }
  return out;
}

export interface ProposalResponse { proposal: TradeProposal; result: 'accepted' | 'rejected' | 'countered' | 'expired'; reaction: string; counter?: TradeProposal }
/**
 * Morning step. Every pending proposal that is due gets an answer: AI clubs accept (the trade is executed), counter (a new
 * pending proposal from the AI club is stored; the original is marked 'countered') or reject; AI offers the user left unanswered
 * expire. Mutates state.trades and everything executeTrade touches. Returns what happened so the caller can write inbox messages.
 */
export function respondToProposals(state: GameState): ProposalResponse[] {
  const out: ProposalResponse[] = [];
  for (const pr of state.trades.slice()) {
    if (pr.status !== 'pending' || !pr.respondBy || pr.respondBy > state.date) continue;
    if (pr.to === state.userTeam) { pr.status = 'expired'; out.push({ proposal: pr, result: 'expired', reaction: 'The offer is off the table.' }); continue; }
    const ev = evaluateTrade(state, pr, pr.to);
    if (ev.acceptable) {
      const r = executeTrade(state, pr);
      if (r.ok) { out.push({ proposal: pr, result: 'accepted', reaction: ev.reaction }); continue; }
      pr.status = 'rejected'; out.push({ proposal: pr, result: 'rejected', reaction: r.text }); continue;
    }
    if (ev.legal && ev.ratio >= 0.7) {
      const fix = makeItWork(state, pr);
      if (fix.status === 'ask' && fix.alternatives.length) {
        const alt = fix.alternatives[0].proposal;
        const counter: TradeProposal = { id: nextId(state, 'tr'), date: state.date, from: pr.to, to: pr.from, give: alt.get, get: alt.give, status: 'pending', respondBy: addDays(state.date, 2), note: fix.text };
        state.trades.push(counter); pr.status = 'countered';
        out.push({ proposal: pr, result: 'countered', reaction: fix.text, counter }); continue;
      }
    }
    pr.status = 'rejected'; out.push({ proposal: pr, result: 'rejected', reaction: ev.reaction });
  }
  return out;
}
/** The user (or staff on his behalf) accepts a pending offer made to his club. Executes it; see executeTrade. */
export function acceptProposal(state: GameState, id: string): TradeResult {
  const pr = state.trades.find(t => t.id === id);
  if (!pr || pr.status !== 'pending') return { ok: false, reasons: ['That offer is no longer available.'], text: 'That offer is no longer available.' };
  const r = executeTrade(state, pr);
  if (!r.ok) pr.status = 'expired';
  return r;
}
/** The user turns down a pending offer. Mutates the proposal's status. */
export function rejectProposal(state: GameState, id: string) { const pr = state.trades.find(t => t.id === id); if (pr && pr.status === 'pending') pr.status = 'rejected'; }

// ---------------------------------------------------------------------------------------------
// AI activity
// ---------------------------------------------------------------------------------------------
/** Expected AI-to-AI trades per day at trade frequency 50, by time of year (roughly 40 a year outside the draft). */
function dailyTradeRate(state: GameState): number {
  if (!tradeWindowOpen(state)) return 0;
  const month = +state.date.slice(5, 7), day = +state.date.slice(8, 10);
  switch (state.phase) {
    case 'REGULAR': { const d = daysBetween(state.date, tradeDeadline(state)); return d < 0 ? 0 : d <= 7 ? 1.1 : d <= 14 ? 0.35 : 0.08; }
    case 'PLAYOFFS': case 'POSTSEASON': case 'TAGS': case 'DRAFT': case 'DONE': return 0;
    case 'FREE_AGENCY': return 0.3;
    case 'PRE_DRAFT': return 0.06;
    case 'POST_DRAFT': return 0.05;
    case 'CAMP': return month === 8 && day >= 22 ? 0.8 : 0.06;
    default: return 0.03;
  }
}
const pickAsset = (k: DraftPick): TradeAsset => ({ t: 'pick', season: k.season, round: k.round, orig: k.orig });
function ownPicks(state: GameState, team: string): DraftPick[] {
  const next = nextDraftSeason(state);
  return state.picks.filter(k => k.owner === team && !k.used && !k.comp && k.season >= next && k.season <= next + 1);
}
function recentlyInvolved(state: GameState, pid: string, days = 21): boolean {
  return state.trades.some(t => daysBetween(t.date, state.date) <= days && [...t.give, ...t.get].some(a => a.t === 'player' && a.pid === pid));
}
const recentDeals = (state: GameState, team: string) => state.tradeLog.filter(t => t.teams.includes(team) && daysBetween(t.date, state.date) <= 30).length;
function sellable(state: GameState, p: Player, team: string): boolean {
  if (p.status !== 'A' || p.exp < 1 || p.contract?.ntc || p.inj) return false;
  if (p.onBlock || p.tradeRequest) return true;
  const strat = state.teams[team].strategy;
  if (strat === 'rebuild' && p.age >= 27 && p.ovr >= 74) return true;
  return p.ovr >= 70 && !isStarter(state, p) && p.pos !== 'QB';
}

function tryAiAiTrade(state: GameState): TradeProposal | null {
  const ids = Object.keys(state.teams).filter(t => t !== state.userTeam);
  const seller = weighted(state, ids, t => (state.teams[t].gm?.tradeFreq ?? 50) * (state.teams[t].strategy === 'rebuild' ? 1.7 : state.teams[t].strategy === 'contend' ? 0.6 : 1));
  const pool = teamPlayers(state, seller).filter(p => sellable(state, p, seller) && !recentlyInvolved(state, p.id, 60));
  if (!pool.length) return null;
  const tried = new Set<string>();
  for (let i = 0; i < 5 && tried.size < pool.length; i++) {
    const p = weighted(state, pool.filter(x => !tried.has(x.id)), x => Math.max(1, x.ovr - 62) * (x.onBlock || x.tradeRequest ? 3 : 1));
    tried.add(p.id);
    const own = playerValue(state, p.id, seller, { own: true });
    if (own < 40) continue;
    let best: { pr: TradeProposal; gain: number } | null = null;
    for (const b of ids) {
      if (b === seller) continue;
      const tb = state.teams[b];
      if (recentDeals(state, b) >= 2 || (tb.needs?.[p.pos] ?? 50) < 52 || (state.teams[seller].strategy !== 'contend' && tb.strategy === 'rebuild' && p.age >= 28)) continue;
      const vb = playerValue(state, p.id, b);
      if (vb < own * 1.05) continue;
      const picks = ownPicks(state, b).map(k => ({ k, vb: pickValue(state, k, b), vs: pickValue(state, k, seller) })).filter(c => c.vb <= vb * 0.97 && c.vs >= own * 1.02).sort((x, y) => x.vb - y.vb);
      if (!picks.length) continue;
      const c = picks[Math.min(picks.length - 1, Math.floor(rand(state) * 2))];
      const pr: TradeProposal = { id: '', date: state.date, from: b, to: seller, give: [pickAsset(c.k)], get: [{ t: 'player', pid: p.id }], status: 'draft' };
      if (tradeBlockers(state, pr).length) continue;
      const gain = (vb - c.vb) * (0.6 + (tb.gm?.tradeFreq ?? 50) / 100) * (0.5 + rand(state));
      if (!best || gain > best.gain) best = { pr, gain };
    }
    if (best) { best.pr.id = nextId(state, 'tr'); state.trades.push(best.pr); if (executeTrade(state, best.pr).ok) return best.pr; best.pr.status = 'rejected'; return null; }
  }
  return null;
}

function tryOfferToUser(state: GameState): TradeProposal | null {
  const u = state.userTeam; if (!state.teams[u]) return null;
  if (state.trades.filter(t => t.status === 'pending' && t.to === u).length >= 2) return null;
  const ids = Object.keys(state.teams).filter(t => t !== u);
  for (let i = 0; i < 8; i++) { const pr = offerFrom(state, weighted(state, ids, t => state.teams[t].gm?.tradeFreq ?? 50)); if (pr) return pr; }
  return null;
}
function offerFrom(state: GameState, b: string): TradeProposal | null {
  const u = state.userTeam;
  const tb = state.teams[b]; const m = Math.max(0, tradeMargin(state));
  const userNeeds = state.teams[u].needs ?? teamNeeds(state, u);
  const finish = (pr: TradeProposal, note: string, fair = 0.8): TradeProposal | null => {
    if (tradeBlockers(state, pr).length || !evaluateTrade(state, pr, b).acceptable) return null;
    const mine = evaluateTrade(state, pr, u);
    if (mine.getValue < mine.giveValue * fair) return null;     // must make sense for the user as well
    pr.id = nextId(state, 'tr'); pr.status = 'pending'; pr.respondBy = addDays(state.date, 2); pr.note = note;
    state.trades.push(pr); return pr;
  };
  if (chance(state, 0.6)) {
    // the AI club wants a player the user can spare
    const targets = teamPlayers(state, u).filter(p => p.status === 'A' && p.exp >= 1 && !p.inj && !recentlyInvolved(state, p.id) && (p.onBlock || (p.ovr >= 70 && !isStarter(state, p))) && (tb.needs?.[p.pos] ?? 50) >= (p.onBlock ? 45 : 55));
    if (!targets.length) return null;
    const p = weighted(state, targets, x => (x.onBlock ? 4 : 1) * Math.max(1, x.ovr - 65));
    const vb = playerValue(state, p.id, b); const vu = playerValue(state, p.id, u, { own: true });
    if (vb < 60) return null;
    const c = ownPicks(state, b).map(k => ({ k, vb: pickValue(state, k, b), vu: pickValue(state, k, u) })).filter(x => x.vb * (1 + m) + 15 <= vb && x.vu >= vu * (p.onBlock ? 0.7 : 0.82)).sort((x, y) => x.vb - y.vb)[0];
    if (!c) return null;
    return finish({ id: '', date: state.date, from: b, to: u, give: [pickAsset(c.k)], get: [{ t: 'player', pid: p.id }], status: 'draft' },
      `The ${tb.nick} need help at ${p.pos} and like ${p.name}.`, p.onBlock ? 0.68 : 0.8);
  }
  // the AI club offers a player it can spare at a position the user needs
  const spare = teamPlayers(state, b).filter(p => sellable(state, p, b) && !recentlyInvolved(state, p.id) && (userNeeds[p.pos] ?? 50) >= 58 && p.ovr >= 72);
  if (!spare.length) return null;
  const p = weighted(state, spare, x => Math.max(1, x.ovr - 68) * ((userNeeds[x.pos] ?? 50) - 40));
  const own = playerValue(state, p.id, b, { own: true }); const vu = playerValue(state, p.id, u);
  const c = ownPicks(state, u).map(k => ({ k, vb: pickValue(state, k, b), vu: pickValue(state, k, u) })).filter(x => x.vb >= own * (1 + m) + 15 && x.vu <= vu * 1.2).sort((x, y) => x.vb - y.vb)[0];
  if (!c) return null;
  return finish({ id: '', date: state.date, from: b, to: u, give: [{ t: 'player', pid: p.id }], get: [pickAsset(c.k)], status: 'draft' },
    `The ${tb.nick} are listening on ${p.name} and think he fits what you need at ${p.pos}.`);
}

/**
 * One day of AI trade activity. Refreshes every club's needs and strategy, then makes AI-to-AI trades (executed at once) and
 * sometimes an offer to the user (stored 'pending', respondBy two days out). Volume follows settings.tradeFrequency, each GM's
 * tradeFreq and the calendar (busy before the deadline, at the start of the league year and at cut-down; nothing between the
 * deadline and the new league year; draft-day pick trades are handled by the draft engine). Returns the proposals created.
 */
export function aiTradeDay(state: GameState): TradeProposal[] {
  const out: TradeProposal[] = [];
  const rate = dailyTradeRate(state) * clamp(state.settings?.tradeFrequency ?? 50, 0, 100) / 50;
  if (rate <= 0) return out;
  for (const t in state.teams) { teamNeeds(state, t); teamStrategy(state, t); }
  let n = Math.floor(rate); if (chance(state, rate - n)) n++;
  for (let i = 0; i < n; i++) { const pr = tryAiAiTrade(state); if (pr) out.push(pr); }
  const blockBoost = teamPlayers(state, state.userTeam).some(p => p.onBlock) ? 0.12 : 0;
  if (chance(state, Math.min(0.75, 0.07 + rate * 0.6 + blockBoost))) { for (let k = 0; k < 3; k++) { const pr = tryOfferToUser(state); if (pr) { out.push(pr); break; } } }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Staff advice
// ---------------------------------------------------------------------------------------------
export interface TradeOpinion { who: 'scout' | 'coach'; name: string; verdict: 'for' | 'against' | 'neutral'; text: string }
/**
 * Two short opinions on a proposal for the user's club. The head scout judges talent and value from the user's scouting
 * estimates (state.scouting.views) or, without one, the true ratings blurred by his NFL rating; the head coach judges scheme fit
 * and what helps on Sunday. Pure. They can disagree.
 */
export function tradeAdvice(state: GameState, pr: TradeProposal, userTeam: string): { scout: TradeOpinion; coach: TradeOpinion } {
  const s = sides(pr, userTeam); const team = state.teams[userTeam];
  const scout = team.scout ? state.staff[team.scout] : undefined; const hc = team.hc ? state.coaches[team.hc] : undefined;
  const sd = 4 - (scout?.ratings?.nfl ?? 55) / 30;
  const seen = (pid: string) => {
    const p = state.players[pid]; const v = state.scouting?.views?.[pid];
    if (v) return { ovr: v.ovr, pot: v.pot };
    const o = Math.round(p.ovr + hashNorm(pid, scout?.id ?? 'scout', 'o') * sd);
    return { ovr: o, pot: Math.max(o, Math.round(p.pot + hashNorm(pid, scout?.id ?? 'scout', 'p') * sd * 1.3)) };
  };
  const val = (a: TradeAsset, own: boolean) => (a.t === 'player' ? playerValue(state, a.pid, userTeam, { ...seen(a.pid), own }) + (a.paidDown || 0) * 60 : assetValue(state, a, userTeam, own));
  const gv = s.give.map(a => ({ a, v: val(a, true) })), rv = s.get.map(a => ({ a, v: val(a, false) }));
  const give = packageValue(gv.map(x => x.v)), get = packageValue(rv.map(x => x.v));
  const bestIn = rv.slice().sort((x, y) => y.v - x.v)[0], bestOut = gv.slice().sort((x, y) => y.v - x.v)[0];
  const d = (a?: { a: TradeAsset }) => (a ? describeAsset(state, a.a) : 'nothing');
  let sv: TradeOpinion['verdict'], st: string;
  if (get >= give * 1.12 + 20) { sv = 'for'; st = `I like it. ${d(bestIn)} is worth more than what we are sending out.`; if (bestIn?.a.t === 'player') { const e = seen(bestIn.a.pid); const p = state.players[bestIn.a.pid]; if (e.pot - e.ovr >= 6 && p.age <= 25) st = `I like it. ${p.name} is still getting better and we would be buying before the price goes up.`; } }
  else if (get <= give * 0.88 - 20) { sv = 'against'; st = bestOut ? `We are giving up too much. I would not move ${d(bestOut)} for this.` : 'There is not enough coming back for my taste.'; }
  else { sv = 'neutral'; st = 'The value is about even. It comes down to what we need.'; }

  const needs = team.needs ?? teamNeeds(state, userTeam);
  let now = 0; let fitNote = '', lossNote = '';
  for (const a of s.get) if (a.t === 'player') {
    const p = state.players[a.pid]; const fit = schemeOvr(p, team) - calcOvr(p.attrs, p.pos); const so = schemeOvr(p, team);
    const top = teamPlayers(state, userTeam).filter(q => q.pos === p.pos && q.status === 'A').map(q => schemeOvr(q, team)).sort((x, y) => y - x);
    const n = Math.max(1, STARTERS[p.pos]); const starts = top.length < n || so > top[n - 1];
    const gain = starts ? (so - (top[n - 1] ?? 50)) * (0.5 + POS_VALUE[p.pos]) * (0.6 + (needs[p.pos] ?? 50) / 100) : 0.5;
    now += p.inj?.seasonEnding ? 0 : gain;
    if (!fitNote) fitNote = fit >= 2 ? `${p.name} is a natural fit for what we run` : fit <= -2 ? `${p.name} does not really fit what we run` : starts ? `${p.name} would start for us at ${p.pos}` : `${p.name} would be depth for us`;
  }
  for (const a of s.give) if (a.t === 'player') {
    const p = state.players[a.pid];
    if (isStarter(state, p) && p.status === 'A') {
      const next = teamPlayers(state, userTeam).filter(q => q.pos === p.pos && q.status === 'A' && q.id !== p.id).map(q => schemeOvr(q, team)).sort((x, y) => y - x)[Math.max(1, STARTERS[p.pos]) - 1] ?? 50;
      now -= Math.max(1, schemeOvr(p, team) - next) * (0.5 + POS_VALUE[p.pos]);
      if (!lossNote) lossNote = `losing ${p.name} leaves a hole at ${p.pos}`;
    }
  }
  let cv: TradeOpinion['verdict'], ct: string;
  if (now >= 2) { cv = 'for'; ct = `${fitNote || 'This helps us'}. It makes us better right now${lossNote ? `, even if ${lossNote}` : ''}.`; }
  else if (now <= -2) { cv = 'against'; ct = `I cannot sign off on this. ${lossNote ? lossNote.charAt(0).toUpperCase() + lossNote.slice(1) : 'It weakens the team I have to put on the field'}${fitNote ? `, even though ${fitNote}` : ''}.`; }
  else { cv = 'neutral'; ct = `${fitNote ? fitNote + ', but it' : 'It'} does not change much for us on Sundays. Draft picks do not help me win this week.`; }
  return { scout: { who: 'scout', name: scout?.name ?? 'Head scout', verdict: sv, text: st }, coach: { who: 'coach', name: hc?.name ?? 'Head coach', verdict: cv, text: ct } };
}
