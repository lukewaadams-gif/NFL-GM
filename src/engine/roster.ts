import type { GameState, Player, Team, Pos } from './types';
import { applyRelease, releaseImpact, minimumContract, practiceSquadContract, teamCapSummary, capYear, minimumSalary } from './cap';
import { autoDepth } from './depth';
import { invalidateValueCache, playerValue, STARTERS } from './value';
import { schemeOvr } from './ratings';
import { tx, msg, news, requestStop } from './inbox';
import { addDays, by } from './util';
import { chance } from './rng';

export const LIMITS = { active: 53, offseason: 90, ps: 17, irReturns: 8 };   // practice squad: 16 plus one international-pathway exemption
export const inRegularSeason = (s: GameState) => s.phase === 'REGULAR' || s.phase === 'PLAYOFFS';
export const teamPlayers = (s: GameState, teamId: string) => Object.values(s.players).filter(p => p.team === teamId);
export function rosterCounts(s: GameState, teamId: string) {
  let active = 0, ps = 0, ir = 0, other = 0;
  for (const p of Object.values(s.players)) { if (p.team !== teamId) continue; if (p.status === 'A') active++; else if (p.status === 'PS') ps++; else if (p.status === 'IR' || p.status === 'PUP') ir++; else other++; }
  return { active, ps, ir, other, total: active + ps + ir + other, limit: inRegularSeason(s) ? LIMITS.active : LIMITS.offseason };
}
/** Problems the league would not allow on game day or at a deadline. */
export function rosterProblems(s: GameState, teamId: string): string[] {
  const c = rosterCounts(s, teamId); const out: string[] = [];
  if (inRegularSeason(s)) { if (c.active > LIMITS.active) out.push(`Active roster is ${c.active}; the limit is ${LIMITS.active}. Release, trade or move ${c.active - LIMITS.active} player(s).`); if (c.ps > LIMITS.ps) out.push(`Practice squad is ${c.ps}; the limit is ${LIMITS.ps}.`); }
  else if (c.active + c.ps > LIMITS.offseason) out.push(`Roster is ${c.active + c.ps}; the offseason limit is ${LIMITS.offseason}.`);
  const cs = teamCapSummary(s, teamId); if (cs.space < 0) out.push(`Over the salary cap by $${(-cs.space).toFixed(2)}M.`);
  if (inRegularSeason(s)) for (const pos of ['QB', 'K', 'P'] as Pos[]) if (!Object.values(s.players).some(p => p.team === teamId && p.status === 'A' && p.pos === pos && !p.inj)) out.push(`No healthy ${pos} on the active roster.`);
  return out;
}

function clearFromTeam(s: GameState, p: Player) {
  const t = p.team ? s.teams[p.team] : undefined;
  if (t) for (const slot in t.depth) t.depth[slot] = t.depth[slot].filter(id => id !== p.id);
  p.onBlock = false; p.shopped = false; p.tradeRequest = false;
}

/** Release a player. Cap effects are applied; vested veterans (4+ seasons) become free agents at once, others pass through waivers for a day. */
export function releasePlayer(s: GameState, pid: string, opts: { postJune1?: boolean; quiet?: boolean } = {}): { ok: boolean; reason?: string; dead?: number } {
  const p = s.players[pid]; if (!p || !p.team) return { ok: false, reason: 'Not on a team.' };
  const team = p.team; const wasPs = p.status === 'PS';
  const imp = p.contract && !wasPs ? applyRelease(s, pid, { postJune1: opts.postJune1 }) : null;
  clearFromTeam(s, p);
  p.lastTeam = team; p.team = null; p.status = 'FA'; p.contract = undefined; p.extension = undefined; p.yearsWithTeam = 0; p.holdout = false;
  const vested = p.exp >= 4 || wasPs || !inRegularSeason(s) && p.exp >= 4;
  if (!vested && !wasPs) s.waivers.push({ pid, from: team, until: addDays(s.date, 1), claims: [] });
  if (!opts.quiet) tx(s, team, 'release', `${s.teams[team].nick} release ${p.pos} ${p.name}${!vested && !wasPs ? ' (waivers)' : ''}`, [pid]);
  invalidateValueCache(s);
  return { ok: true, dead: imp ? (imp as any).deadNow ?? (imp as any).deadThisYear ?? 0 : 0 };
}
export { releaseImpact };

/** Sign a street free agent to a one-year minimum deal (or to the practice squad). Negotiated deals go through contracts.ts instead. */
export function signMinimum(s: GameState, pid: string, teamId: string, toPracticeSquad = false): { ok: boolean; reason?: string } {
  const p = s.players[pid]; if (!p || p.status !== 'FA') return { ok: false, reason: 'Player is not a free agent.' };
  if (s.waivers.some(w => w.pid === pid)) return { ok: false, reason: 'Player is on waivers; put in a claim instead.' };
  const c = rosterCounts(s, teamId); const year = capYear(s);
  if (toPracticeSquad) {
    if (c.ps >= LIMITS.ps) return { ok: false, reason: 'Practice squad is full.' };
    if (!inRegularSeason(s)) return { ok: false, reason: 'Practice squads only exist during the season.' };
    p.contract = practiceSquadContract(s, p.exp, year, Math.max(1, 19 - s.week)); p.status = 'PS';
  } else {
    const cs = teamCapSummary(s, teamId); const cost = minimumSalary(p.exp, year);
    if (inRegularSeason(s) && c.active >= LIMITS.active) return { ok: false, reason: 'Active roster is full (53). Make room first.' };
    if (!inRegularSeason(s) && c.active + c.ps >= LIMITS.offseason) return { ok: false, reason: 'Roster is full (90).' };
    if (cs.space < cost * (inRegularSeason(s) ? Math.max(0.1, (19 - s.week) / 18) : 0.3)) return { ok: false, reason: 'Not enough cap space.' };
    p.contract = minimumContract(p.exp, year); p.status = 'A';
  }
  p.team = teamId; p.yearsWithTeam = 0; p.acquired = s.date; p.morale = 66;
  tx(s, teamId, 'sign', `${s.teams[teamId].nick} sign ${p.pos} ${p.name}${toPracticeSquad ? ' to the practice squad' : ''}`, [pid]);
  invalidateValueCache(s);
  return { ok: true };
}
/** Promote a practice-squad player to the 53 on a minimum contract. */
export function promoteFromPS(s: GameState, pid: string): { ok: boolean; reason?: string } {
  const p = s.players[pid]; if (!p || p.status !== 'PS' || !p.team) return { ok: false, reason: 'Not on a practice squad.' };
  if (rosterCounts(s, p.team).active >= LIMITS.active) return { ok: false, reason: 'Active roster is full (53).' };
  p.contract = minimumContract(p.exp, capYear(s)); p.status = 'A';
  tx(s, p.team, 'promote', `${s.teams[p.team].nick} sign ${p.pos} ${p.name} from the practice squad`, [pid]); return { ok: true };
}
export function demoteToPS(s: GameState, pid: string): { ok: boolean; reason?: string } {
  const p = s.players[pid]; if (!p || p.status !== 'A' || !p.team) return { ok: false, reason: 'Not on the active roster.' };
  if (!inRegularSeason(s)) return { ok: false, reason: 'Practice squads only exist during the season.' };
  if (p.exp > 2 && Object.values(s.players).filter(x => x.team === p.team && x.status === 'PS' && x.exp > 2).length >= 6) return { ok: false, reason: 'Only six practice-squad spots can go to veterans.' };
  if (rosterCounts(s, p.team).ps >= LIMITS.ps) return { ok: false, reason: 'Practice squad is full.' };
  if (p.contract && p.contract.apy > 1.5) return { ok: false, reason: 'His contract is too large for the practice squad; he would have to be released first.' };
  clearFromTeam(s, p); p.contract = practiceSquadContract(s, p.exp, capYear(s), Math.max(1, 19 - s.week)); p.status = 'PS';
  tx(s, p.team, 'ps', `${s.teams[p.team].nick} move ${p.pos} ${p.name} to the practice squad (cleared waivers)`, [pid]); return { ok: true };
}
/** Injured reserve: frees a roster spot; the player must miss at least four games, and only eight players a season may return. */
export function placeOnIR(s: GameState, pid: string): { ok: boolean; reason?: string } {
  const p = s.players[pid]; if (!p || !p.team || !p.inj) return { ok: false, reason: 'Only injured players can go on injured reserve.' };
  if (p.status !== 'A') return { ok: false, reason: 'Not on the active roster.' };
  clearFromTeam(s, p); p.status = 'IR'; p.inj.weeksLeft = Math.max(p.inj.weeksLeft ?? 4, 4); p.inj.canReturn = !p.inj.seasonEnding;
  tx(s, p.team, 'ir', `${s.teams[p.team].nick} place ${p.pos} ${p.name} on injured reserve`, [pid]); return { ok: true };
}
export function irReturnsUsed(s: GameState, teamId: string) { return Number(s.flags[`irReturns_${teamId}_${s.season}`] ?? 0); }
export function activateFromIR(s: GameState, pid: string): { ok: boolean; reason?: string } {
  const p = s.players[pid]; if (!p || !p.team || p.status !== 'IR') return { ok: false, reason: 'Not on injured reserve.' };
  if (p.inj && (p.inj.weeksLeft ?? 0) > 0) return { ok: false, reason: `Not healthy yet (${p.inj.weeksLeft} week(s) left).` };
  if (inRegularSeason(s)) {
    if (irReturnsUsed(s, p.team) >= LIMITS.irReturns) return { ok: false, reason: 'All eight return designations are used this season.' };
    if (rosterCounts(s, p.team).active >= LIMITS.active) return { ok: false, reason: 'Active roster is full (53).' };
    s.flags[`irReturns_${p.team}_${s.season}`] = irReturnsUsed(s, p.team) + 1;
  }
  p.status = 'A'; p.inj = undefined;
  tx(s, p.team, 'activate', `${s.teams[p.team].nick} activate ${p.pos} ${p.name} from injured reserve`, [pid]); return { ok: true };
}

/** Waiver claims resolve a day after release: the claiming club with the worst record gets the player and his contract is replaced by a minimum deal (simplification). */
export function processWaivers(s: GameState) {
  const order = Object.values(s.teams).sort((a, b) => (a.record.w - a.record.l) - (b.record.w - b.record.l));
  for (const w of s.waivers.filter(x => x.until <= s.date)) {
    const p = s.players[w.pid]; if (!p || p.status !== 'FA') continue;
    const claimers = new Set(w.claims);
    for (const t of order) {   // AI interest
      if (t.id === s.userTeam || t.id === w.from) continue;
      const need = (t.needs?.[p.pos] ?? 30);
      if (p.ovr >= 70 && need >= 55 && chance(s, 0.35) && rosterCounts(s, t.id).active < LIMITS.active + (inRegularSeason(s) ? 0 : 37)) claimers.add(t.id);
    }
    const winner = order.find(t => claimers.has(t.id));
    if (winner) {
      p.team = winner.id; p.status = 'A'; p.contract = minimumContract(p.exp, capYear(s)); p.yearsWithTeam = 0; p.acquired = s.date;
      tx(s, winner.id, 'claim', `${winner.nick} claim ${p.pos} ${p.name} off waivers`, [p.id]);
      if (winner.id === s.userTeam) msg(s, 'transaction', 'League Office', `Waiver claim awarded: ${p.name}`, `Your claim on ${p.pos} ${p.name} was successful. He joins the active roster.`, { screen: 'roster' });
      else if (claimers.has(s.userTeam)) msg(s, 'transaction', 'League Office', `Waiver claim lost: ${p.name}`, `${p.name} was awarded to ${winner.name}, who had priority.`, { screen: 'freeagents' });
      if (winner.id !== s.userTeam && rosterCounts(s, winner.id).active > rosterCounts(s, winner.id).limit) trimRoster(s, winner.id);
    }
  }
  s.waivers = s.waivers.filter(x => x.until > s.date);
  invalidateValueCache(s);
}
export function claimWaiver(s: GameState, pid: string): { ok: boolean; reason?: string } {
  const w = s.waivers.find(x => x.pid === pid); if (!w) return { ok: false, reason: 'Player is not on waivers.' };
  if (!w.claims.includes(s.userTeam)) w.claims.push(s.userTeam); return { ok: true };
}

const MIN_AT: Partial<Record<Pos, number>> = { QB: 2, RB: 3, WR: 5, TE: 3, OT: 3, OG: 3, C: 2, EDGE: 4, DT: 4, LB: 4, CB: 5, S: 4, K: 1, P: 1, LS: 1 };
function countAt(s: GameState, teamId: string, pos: Pos, healthyOnly = true) { return Object.values(s.players).filter(p => p.team === teamId && p.status === 'A' && p.pos === pos && (!healthyOnly || !p.inj)).length; }
/** Cut the least valuable active players until the club is at the limit (never below a minimum at each position). */
export function trimRoster(s: GameState, teamId: string, limit?: number) {
  const c = rosterCounts(s, teamId); const lim = limit ?? c.limit;
  let over = inRegularSeason(s) ? c.active - lim : c.active + c.ps - lim;
  if (over <= 0) return;
  const mine = Object.values(s.players).filter(p => p.team === teamId && p.status === 'A');
  const cnt: Partial<Record<Pos, number>> = {}; for (const p of mine) cnt[p.pos] = (cnt[p.pos] ?? 0) + 1;
  const cands = mine.map(p => ({ p, v: playerValue(s, p.id, teamId, { own: true }) - (p.inj ? 20 : 0) })).sort((a, b) => a.v - b.v);
  let psCount = c.ps;
  for (const { p: cut } of cands) {
    if (over <= 0) break;
    if ((cnt[cut.pos] ?? 0) <= (MIN_AT[cut.pos] ?? 1)) continue;
    cnt[cut.pos]!--; over--;
    if (inRegularSeason(s) && cut.exp <= 2 && psCount < LIMITS.ps && (!cut.contract || cut.contract.apy <= 1.5) && demoteToPS(s, cut.id).ok) { psCount++; continue; }
    releasePlayer(s, cut.id);
  }
}
/** Best available free agent at a position for a club (by rating in its scheme). */
export function bestFreeAgent(s: GameState, teamId: string, pos: Pos, maxOvr = 99): Player | undefined {
  const t = s.teams[teamId]; let best: Player | undefined, bv = -1;
  for (const p of Object.values(s.players)) { if (p.status !== 'FA' || p.pos !== pos || p.inj || p.ovr > maxOvr) continue; if (s.waivers.some(w => w.pid === p.id)) continue; if (s.negotiations[p.id] && !s.negotiations[p.id].closed) continue; const v = schemeOvr(p, t) - Math.max(0, p.age - 31) * 1.5; if (v > bv) { bv = v; best = p; } }
  return best;
}

/** Routine roster upkeep a club's staff does every week: IR for long injuries, fill holes from the practice squad or street, stay at the limit. */
export function aiRosterDay(s: GameState, teamId: string) {
  const t = s.teams[teamId]; const season = inRegularSeason(s);
  for (const p of teamPlayers(s, teamId)) {
    if (p.status === 'A' && p.inj && (p.inj.weeksLeft ?? 0) >= 5 && season) placeOnIR(s, p.id);
    else if (p.status === 'IR' && (!p.inj || (p.inj.weeksLeft ?? 0) <= 0) && p.inj?.canReturn !== false) { if (rosterCounts(s, teamId).active >= LIMITS.active && season) trimRoster(s, teamId, LIMITS.active - 1); activateFromIR(s, p.id); }
  }
  if (season) {
    const healthy: Partial<Record<Pos, number>> = {}; for (const p of Object.values(s.players)) if (p.team === teamId && p.status === 'A' && !p.inj) healthy[p.pos] = (healthy[p.pos] ?? 0) + 1;
    for (const pos of Object.keys(MIN_AT) as Pos[]) {
      if ((healthy[pos] ?? 0) >= Math.max(STARTERS[pos] ?? 1, (MIN_AT[pos] ?? 1) - 1)) continue;
      let guard = 4;
      while (countAt(s, teamId, pos) < Math.max(STARTERS[pos] ?? 1, (MIN_AT[pos] ?? 1) - 1) && guard-- > 0) {
        const ps = teamPlayers(s, teamId).filter(p => p.status === 'PS' && p.pos === pos && !p.inj).sort(by(p => p.ovr))[0];
        const fa = bestFreeAgent(s, teamId, pos);
        if (rosterCounts(s, teamId).active >= LIMITS.active) trimRoster(s, teamId, LIMITS.active - 1);
        if (ps && (!fa || ps.ovr >= fa.ovr - 2)) promoteFromPS(s, ps.id); else if (fa) { if (!signMinimum(s, fa.id, teamId).ok) break; } else break;
      }
    }
    trimRoster(s, teamId);
    // keep the practice squad stocked with young players
    let guard = 6;
    while (rosterCounts(s, teamId).ps < LIMITS.ps - 2 && guard-- > 0) {
      const psCnt: Partial<Record<Pos, number>> = {}; for (const p of Object.values(s.players)) if (p.team === teamId && p.status === 'PS') psCnt[p.pos] = (psCnt[p.pos] ?? 0) + 1;
      const need = (Object.keys(MIN_AT) as Pos[]).sort(by(pos => (t.needs?.[pos] ?? 30) - (psCnt[pos] ?? 0) * 25))[0];
      const fa = Object.values(s.players).filter(p => p.status === 'FA' && p.pos === need && p.exp <= 2 && !p.inj && !s.waivers.some(w => w.pid === p.id)).sort(by(p => p.pot))[0];
      if (!fa || !signMinimum(s, fa.id, teamId, true).ok) break;
    }
  } else trimRoster(s, teamId);
  if (teamId !== s.userTeam || s.settings.auto.depthChart === 'staff') autoDepth(s, teamId); else autoDepth(s, teamId);
}

/** Weekly healing; returns players who became available. */
export function healInjuries(s: GameState) {
  for (const p of Object.values(s.players)) {
    if (!p.inj) continue;
    const t = p.team ? s.teams[p.team] : undefined; const trainer = t ? s.staff[t.trainer ?? ''] : undefined;
    const skill = trainer ? (trainer.ratings.rehabLegs + trainer.ratings.rehabArms + trainer.ratings.rehabBack + trainer.ratings.rehabOther) / 4 : 50;
    const extra = chance(s, Math.max(0, (skill - 55) / 220)) ? 1 : 0;   // good trainers occasionally shave a week
    p.inj.weeksLeft = Math.max(0, (p.inj.weeksLeft ?? 1) - 1 - extra);
    if (p.inj.weeksLeft <= 0) {
      if (p.status === 'SUSP') { p.status = 'A'; p.inj = undefined; continue; }
      if (p.status === 'IR') { if (p.team === s.userTeam && s.settings.auto.injuredReserve === 'you') { if (!s.flags[`irReady_${p.id}`]) { s.flags[`irReady_${p.id}`] = true; msg(s, 'injury', 'Head Athletic Trainer', `${p.name} is ready to return`, `${p.name} has recovered and can be activated from injured reserve (${irReturnsUsed(s, p.team)} of ${LIMITS.irReturns} return designations used).`, { screen: 'roster' }); } } continue; }
      p.inj = undefined;
      if (p.team === s.userTeam) msg(s, 'injury', 'Head Athletic Trainer', `${p.name} cleared to play`, `${p.name} is healthy and available again.`, { screen: 'roster' });
    }
  }
}

/** Apply a new injury from a game. The team doctor's diagnosis skill decides how accurate the first estimate is. */
export function applyInjury(s: GameState, pid: string, desc: string, weeks: number) {
  const p = s.players[pid]; if (!p) return;
  const seasonEnding = weeks >= 20;
  p.inj = { desc, weeksLeft: weeks, seasonEnding, date: s.date, canReturn: !seasonEnding };
  if (p.team === s.userTeam) {
    const starter = isStarterish(s.teams[p.team], pid);
    msg(s, 'injury', 'Team Doctor', `${p.name}: ${desc}`, `${p.name} (${p.pos}) suffered a ${desc}. Expected to miss ${seasonEnding ? 'the rest of the season' : weeks + ' week' + (weeks > 1 ? 's' : '')}.${weeks >= 4 ? ' Injured reserve would free his roster spot; he would have to miss at least four games.' : ''}`, { screen: 'player', params: { id: pid } }, starter);
    if (starter && weeks >= 2) requestStop(s, 'injuries', `${p.name} is injured (${desc})`, { screen: 'roster' });
  } else if (p.ovr >= 86 && weeks >= 4) news(s, `${p.last} ${seasonEnding ? 'out for the season' : 'to miss ' + weeks + ' weeks'}`, `${s.teams[p.team!]?.name} ${p.pos} ${p.name} suffered a ${desc} and ${seasonEnding ? 'will miss the rest of the season' : 'is expected to miss about ' + weeks + ' weeks'}.`, p.team!, ['injury']);
}
function isStarterish(t: Team, pid: string) { for (const slot in t.depth) { const i = t.depth[slot].indexOf(pid); if (i >= 0 && i <= 1) return true; } return false; }
