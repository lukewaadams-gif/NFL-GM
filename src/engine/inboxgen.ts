import type { GameState, Player, Pos } from './types';
import { msg } from './inbox';
import { chance, pick } from './rng';
import { by, fmtMoney } from './util';
import { expiringContracts, teamCapSummary } from './cap';
import { marketValue } from './contracts';
import { jobSecurity, jobSecurityLabel } from './owner';
import { teamChemistry } from './morale';
import { shown } from './scouting';
import { inRegularSeason } from './roster';
import { GROUP_OF } from './types';

/** Routine front-office mail: the things that land in a GM's inbox between the big events. Called weekly. */
export function weeklyInbox(s: GameState) {
  const t = s.teams[s.userTeam]; const wk = s.week; const season = inRegularSeason(s);
  const hc = s.coaches[t.hc ?? '']; const scout = s.staff[t.scout ?? ''];
  const mine = Object.values(s.players).filter(p => p.team === t.id);
  // agents of players in the last year of their deals ask about extensions
  if (season && wk >= 3 && wk <= 15 && chance(s, 0.35)) {
    const exp = expiringContracts(s, t.id).map(e => s.players[e.pid]).filter(p => p && p.ovr >= 76 && !p.extension && !s.flags[`extAsk_${p.id}`]).sort(by(p => p.ovr));
    const p = exp[0];
    if (p) { s.flags[`extAsk_${p.id}`] = true; const mv = marketValue(s, p);
      msg(s, 'contract', `Agent for ${p.name}`, `${p.name} would like to talk about an extension`, `${p.name} is in the final year of his contract. His side is open to an extension now rather than testing free agency in March; players like him are getting around ${fmtMoney(mv.apy)} per year over ${mv.years} years.`, { screen: 'contract', params: { id: p.id } }); }
  }
  // the head coach asks for help where the roster is thin
  if (hc && (season ? wk % 4 === 2 : chance(s, 0.2))) {
    const needs = Object.entries(t.needs ?? {}).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 2).filter(([, v]) => (v as number) >= 60);
    if (needs.length) msg(s, 'staff', hc.name, `Coach's request: help at ${needs.map(n => n[0]).join(' and ')}`, `"${pick(s, ['We are a player short', 'I am not comfortable with our depth', 'We need another body', 'I would like an upgrade'])} at ${needs.map(n => n[0]).join(' and ')}. If there is anything on the market or the practice squad, I would use him."`, { screen: season ? 'freeagents' : 'players' });
  }
  // head scout: prospects whose stock moved, monthly
  if (scout && s.date.slice(8) <= '07' && Object.keys(s.prospects).length) {
    const top = Object.values(s.prospects).filter(p => !p.drafted).map(p => ({ p, v: shown(s, p) })).sort((a, b) => (b.v.ovr * 0.45 + b.v.pot * 0.55) - (a.v.ovr * 0.45 + a.v.pot * 0.55));
    const need = Object.entries(t.needs ?? {}).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 3).map(n => n[0] as Pos);
    const fits = top.filter(x => need.includes(x.p.pos)).slice(0, 4);
    if (fits.length) msg(s, 'scouting', scout.name, 'Monthly scouting memo', `Prospects I like at our positions of need:\n\n${fits.map(x => `• ${x.p.pos} ${x.p.name}, ${x.p.school} (${GROUP_OF[x.p.pos]}): ${x.v.ovr} now, ${x.v.pot} potential${x.p.consensusRank ? `, media rank ${x.p.consensusRank}` : ''}`).join('\n')}\n\nMore effort in those conference and position cells would sharpen these grades.`, { screen: 'prospects' });
  }
  // owner check-in at midseason
  if (season && wk === 9 && !s.flags[`ownerMid_${s.season}`]) {
    s.flags[`ownerMid_${s.season}`] = true; const sec = jobSecurity(s);
    msg(s, 'owner', t.owner.name, 'Midseason check-in', `"We are ${t.record.w}-${t.record.l}. ${sec >= 62 ? 'I like where this is heading.' : sec >= 40 ? 'I expected a little more by now.' : 'This is not good enough, and I need to see a response.'}" Job security: ${jobSecurityLabel(sec)}.\n\nThe trade deadline is close if you want to buy or sell.`, { screen: 'owner' });
  }
  // cap warning
  const cs = teamCapSummary(s, t.id);
  if (cs.space < 1 && !s.flags[`capWarn_${s.date.slice(0, 7)}`]) { s.flags[`capWarn_${s.date.slice(0, 7)}`] = true; msg(s, 'contract', 'Director of Football Administration', cs.space < 0 ? 'We are over the salary cap' : 'Cap room is nearly gone', `Cap room is ${fmtMoney(cs.space, 2)}. ${cs.space < 0 ? 'We cannot sign anyone and must get compliant: restructure a large base salary, release a player, or trade salary away.' : 'An injury replacement would not fit. A restructure would create room.'}`, { screen: 'salaries' }, cs.space < 0); }
  // locker-room temperature, monthly
  if (season && wk % 5 === 0) { const chem = teamChemistry(s, t.id); const unhappy = mine.filter(p => p.morale < 40 && p.status === 'A').sort(by(p => p.ovr)).slice(0, 4);
    msg(s, 'chemistry', hc?.name ?? 'Head Coach', `Locker room report: ${chem >= 70 ? 'strong' : chem >= 55 ? 'steady' : 'tense'}`, `Chemistry is ${chem}/100.${unhappy.length ? `\n\nUnhappy: ${unhappy.map(p => `${p.pos} ${p.name} (${(p.moraleNotes ?? []).join(', ').toLowerCase() || 'general frustration'})`).join('; ')}.` : ' Nobody is causing problems.'}`, { screen: 'roster' }); }
  void ({} as Player);
}
