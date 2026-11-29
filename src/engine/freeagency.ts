import type { GameState, Player, Pos } from './types';
import { applyContractExpiry, applyTag, capYear, computeRollover, expiringContracts, lastContractYear, minimumContract, playerFreeAgentType, teamCapSummary, fifthYearOptionValue, exerciseFifthYearOption, declineFifthYearOption, franchiseTagValue } from './cap';
import { aiCompetingOffers, resolveDecision, marketValue } from './contracts';
import { invalidateValueCache, playerValue, STARTERS, teamNeeds, teamStrategy } from './value';
import { autoDepth } from './depth';
import { emptyRecord } from './standings';
import { msg, news, tx, requestStop } from './inbox';
import { rosterCounts, signMinimum, trimRoster, bestFreeAgent, LIMITS } from './roster';
import { chance } from './rng';
import { by, fmtMoney } from './util';
import { restructureOptions, applyRestructure, releaseImpact } from './cap';
import { releasePlayer } from './roster';

const offer = (s: GameState, pid: string) => s.offers.filter(o => o.pid === pid && o.status === 'pending');

/** Tag window: AI clubs tag their best pending free agent when he is clearly worth it; the user is told who is expiring. */
export function openTagWindow(s: GameState) {
  for (const t of Object.values(s.teams)) {
    const exp = expiringContracts(s, t.id).filter(e => e.faType === 'UFA');
    if (t.id === s.userTeam) {
      const list = expiringContracts(s, t.id);
      if (list.length) msg(s, 'contract', 'Director of Football Administration', `${list.length} contracts expire on March 10`, `Players whose deals run out at the start of the new league year:\n\n${list.slice(0, 18).map(e => `• ${e.pos} ${e.name} (${e.ovr}) — ${e.faType}${e.voidDead ? `, ${fmtMoney(e.voidDead)} of void-year money hits the cap` : ''}`).join('\n')}\n\nYou can extend them, use the franchise or transition tag (deadline March 2), or tender restricted free agents (deadline March 10).`, { screen: 'contracts' }, true);
      continue;
    }
    const best = exp.map(e => s.players[e.pid]).filter(Boolean).sort(by(p => p.ovr))[0];
    if (!best || best.ovr < 86 || best.age > 31) continue;
    const cost = franchiseTagValue(s, best.pos, capYear(s) + 1, best.id);
    const worth = marketValue(s, best).apy;
    if (worth > cost * 0.8 && chance(s, 0.6)) { const r = applyTag(s, best.id, 'franchise'); if (r.ok) { tx(s, t.id, 'tag', `${t.nick} place the franchise tag on ${best.pos} ${best.name} (${fmtMoney(r.value)})`, [best.id]); news(s, `${t.nick} tag ${best.last}`, `The ${t.name} used the franchise tag on ${best.pos} ${best.name}, worth ${fmtMoney(r.value)} for one year.`, t.id, ['contract']); } }
  }
}

/** AI clubs re-sign some of their own pending free agents before the market opens (simple: good, not-old players at market rate). */
export function aiResignOwn(s: GameState) {
  for (const t of Object.values(s.teams)) {
    if (t.id === s.userTeam) continue;
    for (const e of expiringContracts(s, t.id)) {
      const p = s.players[e.pid]; if (!p || p.extension) continue;
      if (e.faType !== 'UFA') continue;
      const keep = p.ovr >= 70 && p.age <= 31 && chance(s, 0.42 + (p.ovr - 70) * 0.025 + p.pers.loyalty / 400);
      if (!keep) continue;
      const mv = marketValue(s, p); const years = Math.max(1, Math.min(4, mv.years));
      const start = lastContractYear(p.contract!) + 1;
      const cs = teamCapSummary(s, t.id, start, { top51: false });
      if (cs.space < mv.apy * 0.8) continue;
      const bonus = mv.apy * years * mv.gtdShare * 0.5;
      p.extension = { signed: capYear(s), years: Array.from({ length: years }, (_, i) => ({ y: start + i, base: +(mv.apy - bonus / years).toFixed(3), pro: +(bonus / years).toFixed(3), roster: 0, workout: 0, option: 0, gtd: i === 0 ? +(mv.apy - bonus / years).toFixed(3) : 0, void: false })), apy: +mv.apy.toFixed(3), total: +(mv.apy * years).toFixed(3), gtdTotal: +(bonus + mv.apy - bonus / years).toFixed(3), rookie: false, ntc: false, source: 'sim' };
      tx(s, t.id, 'extension', `${t.nick} re-sign ${p.pos} ${p.name}: ${years} year${years > 1 ? 's' : ''}, ${fmtMoney(mv.apy * years)}`, [p.id]);
    }
  }
}

/** March 10: the league year turns over. Space rolls over, contracts expire, restricted free agents are tendered and everyone else hits the market. */
export function rolloverLeagueYear(s: GameState) {
  const old = s.season, year = old + 1;
  for (const id in s.teams) computeRollover(s, id, old);
  let userLost: Player[] = [];
  for (const p of Object.values(s.players)) {
    if (!p.team || !p.contract) continue;
    if (lastContractYear(p.contract) >= year) continue;
    const team = p.team; const t = s.teams[team];
    if (p.status === 'PS') {   // practice-squad deals end with the season; clubs keep their better prospects on reserve/future deals
      if ((p.pot >= 68 && p.exp <= 3) || team === s.userTeam) { p.contract = minimumContract(p.exp, year); p.status = 'A'; } else { p.team = null; p.status = 'FA'; p.contract = undefined; p.lastTeam = team; }
      continue;
    }
    if (p.extension) { applyContractExpiry(s, p.id, year); continue; }
    const type = playerFreeAgentType(s, p.id);
    if (type !== 'UFA') {
      const wants = team === s.userTeam ? (s.settings.auto.tagsTenders === 'staff' ? p.ovr >= 64 : s.flags[`tender_${p.id}`] != null) : p.ovr >= 66 || p.pot >= 76;
      if (wants) {
        const kind = type === 'ERFA' ? 'erfa' : (team === s.userTeam && typeof s.flags[`tender_${p.id}`] === 'string' ? s.flags[`tender_${p.id}`] as any : p.ovr >= 82 ? 'rfa-second' : 'rfa-original');
        const r = applyTag(s, p.id, kind);
        if (r.ok) { applyContractExpiry(s, p.id, year); tx(s, team, 'tender', `${t.nick} tender ${p.pos} ${p.name} (${fmtMoney(r.value)})`, [p.id]); continue; }
      }
    }
    applyContractExpiry(s, p.id, year);
    for (const slot in t.depth) t.depth[slot] = t.depth[slot].filter(id => id !== p.id);
    p.lastTeam = team; p.faStatus = type === 'UFA' ? 'UFA' : 'UFA'; p.team = null; p.status = 'FA'; p.contract = undefined; p.onBlock = false; p.tradeRequest = false; p.holdout = false;
    if (team === s.userTeam) userLost.push(p);
  }
  s.season = year; s.week = 0; s.phase = 'FREE_AGENCY';   // the cap engine keys salary-earned and top-51 rules off the phase
  for (const t of Object.values(s.teams)) { t.record = emptyRecord(); t.eliminated = false; t.playoffSeed = null; }
  invalidateValueCache(s);
  for (const id in s.teams) if (id !== s.userTeam || s.settings.auto.restructures === 'staff') aiCapFix(s, id, id === s.userTeam ? 1 : 6);
  invalidateValueCache(s);
  for (const id in s.teams) { autoDepth(s, id); s.teams[id].needs = teamNeeds(s, id); s.teams[id].strategy = teamStrategy(s, id); }
  const top = Object.values(s.players).filter(p => p.status === 'FA').sort(by(p => p.ovr)).slice(0, 12);
  news(s, `Free agency opens`, `The new league year is under way. The best available players: ${top.map(p => `${p.pos} ${p.name}`).join(', ')}.`, undefined, ['free-agency']);
  if (userLost.length) msg(s, 'contract', 'Director of Football Administration', `${userLost.length} of your players are now free agents`, userLost.sort(by(p => p.ovr)).slice(0, 20).map(p => `• ${p.pos} ${p.name} (${p.ovr})`).join('\n') + `\n\nYou can still bid for them on the Free Agents page.`, { screen: 'freeagents' }, true);
  const cs = teamCapSummary(s, s.userTeam);
  msg(s, 'league', 'League Office', `${year} salary cap: ${fmtMoney(s.capByYear[String(year)])}`, `The ${year} league year has begun. Your adjusted cap is ${fmtMoney(cs.limit)} including rollover; you have ${fmtMoney(cs.space)} of room. During the offseason only your 51 largest cap charges count.`, { screen: 'finances' });
}

/** One day of the free-agent market: rival bids, decisions, and news. */
export function faDaily(s: GameState) {
  const marketOpen = s.phase === 'FREE_AGENCY' || s.phase === 'PRE_DRAFT' || s.phase === 'POST_DRAFT' || s.phase === 'CAMP' || s.phase === 'DRAFT';
  const daysIn = s.flags.faOpened ? Math.round((Date.parse(s.date) - Date.parse(String(s.flags.faOpened))) / 864e5) : 99;
  // players the user is negotiating with always get market action; in the offseason the top of the market is worked every day
  const active = new Set<string>(Object.keys(s.negotiations).filter(pid => !s.negotiations[pid].closed));
  if (marketOpen) {
    const pool = Object.values(s.players).filter(p => p.status === 'FA' && !p.inj).sort(by(p => p.ovr));
    const n = daysIn < 4 ? 70 : daysIn < 14 ? 40 : 15;
    for (const p of pool.slice(0, n)) if (p.ovr >= (daysIn < 14 ? 70 : 74)) active.add(p.id);
  }
  for (const pid of active) {
    const p = s.players[pid]; if (!p) { delete s.negotiations[pid]; continue; }
    const neg = s.negotiations[pid];
    const userIn = !!neg && !neg.ai && !neg.closed;
    if (p.status === 'FA') aiCompetingOffers(s, pid, { autoOpen: marketOpen });
    const hadUserOffer = offer(s, pid).some(o => o.team === s.userTeam);
    const before = p.team;
    const res = resolveDecision(s, pid);
    if (res.status === 'accepted' && res.offer) {
      const to = res.offer.team; const t = s.teams[to]; const yrs = res.offer.terms.years; const total = res.offer.terms.salaries.reduce((a, b) => a + b, 0) + res.offer.terms.signingBonus + res.offer.terms.rosterBonus.reduce((a, b) => a + b, 0);
      const ext = before === to && p.status !== 'FA' && !!p.extension;
      if (p.ovr >= 80 || to === s.userTeam) news(s, ext ? `${p.last} signs extension with ${t.nick}` : `${p.last} signs with ${t.nick}`, `${p.pos} ${p.name} agreed to a ${yrs}-year, ${fmtMoney(total)} ${ext ? 'extension' : 'contract'} with the ${t.name}.`, to, ['contract']);
      if (to === s.userTeam) { msg(s, 'contract', `Agent for ${p.name}`, `${p.name} accepts your offer`, `${p.name} has agreed to terms: ${yrs} year${yrs > 1 ? 's' : ''}, ${fmtMoney(total)}.`, { screen: 'player', params: { id: pid } }, true); autoDepth(s, to); }
      else { if (hadUserOffer || userIn) msg(s, 'contract', `Agent for ${p.name}`, `${p.name} signs with ${t.nick}`, `${p.name} chose the ${t.name} (${yrs} year${yrs > 1 ? 's' : ''}, ${fmtMoney(total)}).`, { screen: 'freeagents' }); if (rosterCounts(s, to).active + rosterCounts(s, to).ps > LIMITS.offseason) trimRoster(s, to); }
      invalidateValueCache(s);
    } else if (res.status === 'counter' && userIn && hadUserOffer) {
      msg(s, 'contract', `Agent for ${p.name}`, `${p.name}: no deal yet`, res.text ?? 'He wants more.', { screen: 'contract', params: { id: pid } });
      requestStop(s, 'people', `${p.name}'s agent has responded`, { screen: 'contract', params: { id: pid } });
    }
  }
  // drop stale AI-only negotiations
  for (const pid in s.negotiations) { const n = s.negotiations[pid]; if (n.ai && (n.closed || s.players[pid]?.status !== 'FA')) delete s.negotiations[pid]; }
  if (s.offers.length > 400) s.offers = s.offers.filter(o => o.status === 'pending' || o.byUser).slice(-400);
}

const WANT0: Partial<Record<Pos, number>> = { QB: 3, RB: 4, WR: 8, TE: 4, OT: 5, OG: 5, C: 3, EDGE: 6, DT: 6, LB: 6, CB: 8, S: 6, K: 1, P: 1, LS: 1 };
/** Offseason depth signings at the minimum, so every club reaches camp with a full depth chart. */
export function aiOffseasonFill(s: GameState, teamId: string, target = 75) {
  if (teamId !== s.userTeam) aiCapFix(s, teamId, 3);
  let guard = 40; const WANT = { ...WANT0 };
  while (guard-- > 0) {
    const c = rosterCounts(s, teamId); if (c.active + c.ps >= Math.min(target, LIMITS.offseason)) break;
    const cnt: Partial<Record<Pos, number>> = {}; for (const p of Object.values(s.players)) if (p.team === teamId && p.status !== 'IR') cnt[p.pos] = (cnt[p.pos] ?? 0) + 1;
    const have = (pos: Pos) => cnt[pos] ?? 0;
    const pos = (Object.keys(WANT) as Pos[]).sort(by(pos => (WANT[pos]! - have(pos)) / WANT[pos]!))[0];
    if (have(pos) >= WANT[pos]! + 2) break;
    const fa = bestFreeAgent(s, teamId, pos, 80); if (!fa) { WANT[pos] = have(pos); continue; }
    if (!signMinimum(s, fa.id, teamId).ok) break;
  }
  void STARTERS; void playerValue;
}

/** Fifth-year option decisions for 2024 first-round picks (deadline in early May). */
export function fifthYearDecisions(s: GameState) {
  for (const p of Object.values(s.players)) {
    if (!p.team || !p.contract || p.contract.fifthYearOption !== 'available') continue;
    const o = fifthYearOptionValue(s, p.id); if (!o.eligible) continue;
    if (p.team === s.userTeam && s.settings.auto.tagsTenders === 'you') continue;
    const worth = marketValue(s, p).apy;
    if (worth >= o.value * 0.85) { exerciseFifthYearOption(s, p.id); tx(s, p.team, 'option', `${s.teams[p.team].nick} exercise the fifth-year option on ${p.pos} ${p.name} (${fmtMoney(o.value)})`, [p.id]); }
    else declineFifthYearOption(s, p.id);
  }
}

/** Get a computer-run club under the cap the way real clubs do: restructure big base salaries first, then release the worst value for money. */
export function aiCapFix(s: GameState, teamId: string, room = 1.5) {
  let guard = 70;
  while (guard-- > 0) {
    const cs = teamCapSummary(s, teamId); if (cs.space >= room) return;
    const mine = Object.values(s.players).filter(p => p.team === teamId && p.contract && p.status !== 'PS');
    // 1) restructure the largest convertible base salary
    let best: { pid: string; save: number; amount: number; voidYears: number } | null = null;
    for (const p of mine) { if (p.age > 33) continue; const r = restructureOptions(s, p.id); if (!r.ok || !r.options.length) continue; const o = r.options.slice().sort((a, b) => b.capSavedNow - a.capSavedNow)[0]; if (o.capSavedNow > (best?.save ?? 1.2)) best = { pid: p.id, save: o.capSavedNow, amount: o.maxConvert, voidYears: o.voidYears }; }
    if (best) { const need = room - cs.space; const amt = Math.min(best.amount, best.amount * Math.min(1, (need + 0.5) / best.save)); const r = applyRestructure(s, best.pid, amt, best.voidYears); if (r.ok) { tx(s, teamId, 'restructure', `${s.teams[teamId].nick} restructure the contract of ${s.players[best.pid].pos} ${s.players[best.pid].name}, creating ${fmtMoney(r.capSavedNow)} of cap room`, [best.pid]); continue; } }
    // 2) release: most cap saved per unit of value lost
    let cut: { pid: string; score: number } | null = null;
    // good players are a last resort: first look only at players a club could actually live without
    for (const maxOvr of [77, 84, 99]) {
      for (const p of mine) { if (p.ovr > maxOvr) continue; const imp = releaseImpact(s, p.id); if (!imp.ok || imp.savingsNow < 0.5) continue; const v = Math.max(5, playerValue(s, p.id, teamId, { own: true })); const sc = imp.savingsNow / v; if (!cut || sc > cut.score) cut = { pid: p.id, score: sc }; }
      if (cut) break;
    }
    if (!cut) return;
    const p = s.players[cut.pid]; if (p.ovr >= 82) news(s, `${s.teams[teamId].nick} release ${p.last} in cap move`, `The ${s.teams[teamId].name} released ${p.pos} ${p.name} to get under the salary cap.`, teamId, ['contract']);
    releasePlayer(s, cut.pid);
  }
}
