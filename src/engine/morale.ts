import type { GameState, Player, Team } from './types';
import { rand, chance, pick, hash01 } from './rng';
import { clamp } from './util';
import { msg, news, requestStop, tx } from './inbox';
import { POS_VALUE } from './ratings';

// Expected role from talent relative to the roster: used for playing-time satisfaction.
export function expectedRole(p: Player): NonNullable<Player['role']> {
  return p.ovr >= 86 ? 'star' : p.ovr >= 75 ? 'starter' : p.ovr >= 67 ? 'rotation' : 'backup';
}
export const MORALE_LABEL = (m: number) => (m >= 85 ? 'Very Happy' : m >= 70 ? 'Happy' : m >= 50 ? 'Normal' : m >= 35 ? 'Unhappy' : 'Angry');

function isStarter(t: Team, pid: string): boolean {
  for (const slot in t.depth) { const i = t.depth[slot].indexOf(pid); if (i === 0 || (i === 1 && ['WR', 'CB', 'S', 'EDGE', 'DT', 'LB', 'OT', 'OG'].some(k => slot.startsWith(k))) || (i === 2 && (slot === 'WR' || slot === 'CB'))) return true; }
  return false;
}
/** Team chemistry 0-100: leaders lift it, unhappy stars drag it. Feeds a small game-day modifier and locker-room events. */
export function teamChemistry(s: GameState, teamId: string): number {
  const ps = Object.values(s.players).filter(p => p.team === teamId && p.status === 'A');
  if (!ps.length) return 50;
  let num = 0, den = 0;
  for (const p of ps) { const w = 1 + (p.pers.leadership / 50) * (p.ovr / 70); num += p.morale * w; den += w; }
  const leaders = ps.filter(p => p.pers.leadership >= 80 && p.ovr >= 72).length;
  const hc = s.coaches[s.teams[teamId].hc ?? ''];
  return Math.round(clamp(num / den + Math.min(leaders, 6) * 1.5 + ((hc?.ratings.leadership ?? 60) - 60) * 0.25, 0, 100));
}

/** Weekly morale update for every rostered player, plus locker-room events for the user's team. */
export function weeklyMorale(s: GameState) {
  const year = s.season;
  for (const t of Object.values(s.teams)) {
    const r = t.record; const gp = r.w + r.l + r.t; const winPct = gp ? (r.w + r.t / 2) / gp : 0.5;
    const hc = s.coaches[t.hc ?? '']; const lead = (hc?.ratings.leadership ?? 60);
    for (const p of Object.values(s.players)) {
      if (p.team !== t.id || p.status === 'FA' || p.status === 'RET') continue;
      const notes: string[] = [];
      let target = 62 + (lead - 60) * 0.2;
      // winning matters more to players who want to win
      const wv = (winPct - 0.5) * (20 + p.pers.winner * 0.35); target += gp >= 3 ? wv : 0;
      if (gp >= 4 && wv > 6) notes.push('Enjoying the winning'); if (gp >= 4 && wv < -6) notes.push('Frustrated by the losing');
      // playing time against expectation
      const exp = p.role ?? expectedRole(p);
      const starting = p.status === 'A' && isStarter(t, p.id);
      if (p.status === 'A' && (exp === 'star' || exp === 'starter') && !starting && !p.inj) { target -= exp === 'star' ? 28 : 16; notes.push('Wants a bigger role'); }
      if (p.status === 'A' && exp === 'backup' && starting) { target += 8; notes.push('Happy to be starting'); }
      if (p.status === 'PS') target -= 3;
      // pay against worth
      const c = p.contract; const cy = c?.years.find(y => y.y === year);
      if (cy && p.exp >= 3) {
        const fair = fairApy(s, p); const paid = c!.apy;
        if (paid < fair * 0.55 && p.ovr >= 80) { target -= 8 + p.pers.greed * 0.12; notes.push('Believes he is underpaid'); }
        else if (paid > fair * 1.2) target += 4;
      }
      if (p.shopped) { target -= 12 * (1 - p.pers.temperament / 140); notes.push('Knows he was shopped'); }
      if (p.contract?.tag === 'franchise') { target -= 8; notes.push('Unhappy about the franchise tag'); }
      if (p.yearsWithTeam && p.yearsWithTeam >= 4) target += p.pers.loyalty * 0.05;
      target = clamp(target + (hash01(p.id, 'mood') - 0.5) * 10, 5, 98);
      p.morale = Math.round(clamp(p.morale + (target - p.morale) * 0.18, 0, 100));
      p.moraleNotes = notes;
    }
  }
  userLockerRoom(s);
}

function fairApy(s: GameState, p: Player): number {
  const cap = s.capByYear[String(s.season)] ?? 300;
  const q = clamp((p.ovr - 62) / 34, 0, 1);
  return Math.max(1.1, cap * 0.2 * POS_VALUE[p.pos] * Math.pow(q, 2.3));
}

function userLockerRoom(s: GameState) {
  const t = s.teams[s.userTeam];
  const mine = Object.values(s.players).filter(p => p.team === t.id && (p.status === 'A' || p.status === 'IR'));
  for (const p of mine) {
    if (p.morale < 30 && p.ovr >= 76 && !p.tradeRequest && chance(s, 0.25 * (1 - p.pers.loyalty / 150))) {
      p.tradeRequest = true;
      msg(s, 'chemistry', p.name, `${p.name} requests a trade`, `${p.name} (${p.pos}) has asked to be traded. ${p.moraleNotes?.length ? 'His agent cites: ' + p.moraleNotes.join('; ').toLowerCase() + '.' : ''} Teammates have noticed, and the request will become public if it drags on.`, { screen: 'player', params: { id: p.id } }, true);
      news(s, `${p.last} wants out of ${t.city}`, `${p.name} has requested a trade from the ${t.name}, according to league sources.`, t.id, ['rumor'], `trade-request-${p.id}`);
      requestStop(s, 'people', `${p.name} requested a trade`, { screen: 'player', params: { id: p.id } });
    } else if (p.morale < 42 && p.ovr >= 72 && chance(s, 0.07)) {
      msg(s, 'chemistry', hcName(s, t), `${p.name} is unhappy`, `Coach's note: ${p.name} has been a problem in meetings this week. ${p.moraleNotes?.join('. ') || 'He is frustrated.'} It would help to address it before it spreads.`, { screen: 'player', params: { id: p.id } });
    }
  }
  const chem = teamChemistry(s, t.id);
  if (chem < 45 && chance(s, 0.2)) msg(s, 'chemistry', hcName(s, t), 'Locker room is splitting', `Chemistry is poor (${chem}/100). Several veterans are unhappy and the younger players are picking sides. Winning, playing time for the right people, or moving a malcontent would help.`, { screen: 'roster' }, true);
}
const hcName = (s: GameState, t: Team) => s.coaches[t.hc ?? '']?.name ?? 'Head Coach';

/** Rare off-field incidents league-wide (suspensions). */
export function weeklyIncidents(s: GameState) {
  for (const p of Object.values(s.players)) {
    if (!p.team || p.status !== 'A') continue;
    if (rand(s) < 0.00035 * (1 + (60 - p.pers.temperament) / 40)) {
      const weeks = pick(s, [1, 1, 2, 2, 4, 6]);
      p.status = 'SUSP'; p.inj = { desc: `Suspended ${weeks} game${weeks > 1 ? 's' : ''} (league discipline)`, weeksLeft: weeks, canReturn: true };
      tx(s, p.team, 'suspension', `${p.name} suspended ${weeks} game${weeks > 1 ? 's' : ''} by the league`, [p.id]);
      news(s, `${p.last} suspended ${weeks} game${weeks > 1 ? 's' : ''}`, `The league has suspended ${s.teams[p.team].name} ${p.pos} ${p.name} for ${weeks} game${weeks > 1 ? 's' : ''} for violating league policy.`, p.team, ['discipline']);
      if (p.team === s.userTeam) { msg(s, 'chemistry', 'League Office', `${p.name} suspended`, `${p.name} has been suspended for ${weeks} game${weeks > 1 ? 's' : ''}. He does not count against the 53 while suspended.`, { screen: 'roster' }, true); requestStop(s, 'people', `${p.name} was suspended`); }
    }
  }
}

/** Offseason holdouts: underpaid, greedy stars on the user's team may stay away until extended. */
export function checkHoldouts(s: GameState) {
  for (const p of Object.values(s.players)) {
    if (p.team !== s.userTeam || p.holdout || !p.contract) continue;
    const left = p.contract.years.filter(y => y.y >= s.season && !y.void).length;
    if (p.ovr >= 84 && left <= 2 && p.contract.apy < fairApy(s, p) * 0.5 && p.pers.greed > 55 && chance(s, 0.35)) {
      p.holdout = true; p.morale = Math.min(p.morale, 35);
      msg(s, 'contract', `Agent for ${p.name}`, `${p.name} will not report without a new deal`, `${p.name} believes he has outplayed his contract (${left} year${left > 1 ? 's' : ''} left at $${p.contract.apy.toFixed(1)}M per year). He will stay away from team activities until an extension is agreed or he is traded.`, { screen: 'contract', params: { id: p.id } }, true);
      news(s, `${p.last} holding out for new contract`, `${p.name} is staying away from the ${s.teams[p.team!].name} as he seeks a new contract.`, p.team!, ['contract'], `holdout-${p.id}`);
      requestStop(s, 'people', `${p.name} is holding out`);
    }
  }
}
