import type { GameState, Game, GameBox, Player } from './types';
import { news } from './inbox';
import { pick, chance, rand, hash01 } from './rng';
import { leagueTable, recordStr } from './standings';
import { by } from './util';
import { playerValue } from './value';

// Template-written league news with multi-part storylines (holdouts, hot seats, award races, rumours).
const VERB_WIN = ['beat', 'top', 'get past', 'hold off', 'handle', 'edge'], VERB_BLOWOUT = ['rout', 'roll past', 'crush', 'dominate', 'run away from'], VERB_CLOSE = ['edge', 'survive', 'slip past', 'outlast', 'escape'];
function statLine(p: Player, l: Record<string, number>): string | null {
  if ((l.att ?? 0) >= 15) return `${p.name} went ${l.cmp ?? 0}-of-${l.att} for ${l.pyd ?? 0} yards${l.ptd ? `, ${l.ptd} touchdown${l.ptd > 1 ? 's' : ''}` : ''}${l.int ? ` and ${l.int} interception${l.int > 1 ? 's' : ''}` : ''}`;
  if ((l.ryd ?? 0) >= 90) return `${p.name} ran for ${l.ryd} yards${l.rtd ? ` and ${l.rtd} score${l.rtd > 1 ? 's' : ''}` : ''} on ${l.car} carries`;
  if ((l.recyd ?? 0) >= 100) return `${p.name} caught ${l.rec} passes for ${l.recyd} yards${l.rectd ? ` and ${l.rectd} touchdown${l.rectd > 1 ? 's' : ''}` : ''}`;
  if ((l.sacks ?? 0) >= 2) return `${p.name} had ${l.sacks} sacks`;
  if ((l.ints ?? 0) >= 2) return `${p.name} intercepted ${l.ints} passes`;
  return null;
}
export function gameRecap(s: GameState, g: Game, box: GameBox) {
  const hs = g.homeScore!, as = g.awayScore!; const tie = hs === as;
  const w = hs >= as ? g.home : g.away, l = hs >= as ? g.away : g.home; const ws = Math.max(hs, as), ls = Math.min(hs, as); const margin = ws - ls;
  const big = g.type !== 'REG' || g.home === s.userTeam || g.away === s.userTeam || margin >= 28 || rand(s) < 0.2;
  if (!big) return;
  const W = s.teams[w], L = s.teams[l];
  const verb = tie ? 'tie' : margin >= 21 ? pick(s, VERB_BLOWOUT) : margin <= 3 ? pick(s, VERB_CLOSE) : pick(s, VERB_WIN);
  const stars: string[] = [];
  for (const pid of Object.keys(box.players).sort((a, b) => hash01(a, g.id) - hash01(b, g.id))) { const p = s.players[pid]; if (!p || p.team !== w) continue; const t = statLine(p, box.players[pid]); if (t) stars.push(t); if (stars.length >= 2) break; }
  const round = { WC: 'wild-card round', DIV: 'divisional round', CON: 'conference championship', SB: 'Super Bowl', REG: '' }[g.type];
  const head = tie ? `${W.nick}, ${L.nick} tie ${ws}-${ls}` : `${W.nick} ${verb} ${L.nick}, ${ws}-${ls}${g.ot ? ' in overtime' : ''}`;
  const body = `${W.city} ${tie ? 'and ' + L.city + ' finished level' : (g.type !== 'REG' ? `won in the ${round}` : `improved to ${recordStr(W.record)}`)}${g.type === 'REG' && !tie ? `; ${L.city} fell to ${recordStr(L.record)}` : ''}. ${stars.join('. ')}${stars.length ? '.' : ''}`;
  news(s, head, body, w, g.type === 'REG' ? ['game'] : ['game', 'playoffs']);
}

export function weeklyNews(s: GameState) {
  const table = leagueTable(s); const wk = s.week;
  if (wk >= 2 && wk <= 18) {
    const top = table.slice(0, 5).map((r, i) => `${i + 1}. ${s.teams[r.id].nick} (${r.w}-${r.l}${r.t ? '-' + r.t : ''})`).join('  ');
    const bottom = table.slice(-3).map(r => `${s.teams[r.id].nick} (${r.w}-${r.l})`).join(', ');
    news(s, `Week ${wk} power rankings`, `${top}\n\nAt the bottom: ${bottom}.`, undefined, ['rankings'], 'power-rankings');
  }
  // hot seat
  if (wk >= 8) for (const r of table.slice(-6)) {
    const t = s.teams[r.id]; const hc = s.coaches[t.hc ?? '']; if (!hc || (hc.since ?? 0) >= s.season) continue;
    if (r.pct < 0.3 && chance(s, 0.12 * (1.4 - t.owner.patience / 100))) news(s, `Pressure builds on ${hc.name}`, `At ${r.w}-${r.l}, ${t.city}'s ${hc.name} is facing questions about his future. ${t.owner.name} has ${t.owner.patience < 45 ? 'a short history of patience' : 'said little publicly'}.`, t.id, ['coaching'], `hotseat-${t.id}`);
  }
  // award race
  if (wk >= 6 && wk % 3 === 0) {
    const key = String(s.season); const qbs = Object.values(s.players).filter(p => p.pos === 'QB' && (p.stats[key]?.att ?? 0) > wk * 18)
      .sort(by(p => (p.stats[key].pyd ?? 0) / 25 + (p.stats[key].ptd ?? 0) * 4 - (p.stats[key].int ?? 0) * 2 + ((p.team ? s.teams[p.team].record.w : 0) * 5)));
    if (qbs.length >= 3) news(s, `MVP watch: ${qbs[0].last} leads the race`, qbs.slice(0, 3).map((p, i) => `${i + 1}. ${p.name}, ${s.teams[p.team!]?.nick}: ${p.stats[key].pyd} yards, ${p.stats[key].ptd ?? 0} TD, ${p.stats[key].int ?? 0} INT`).join('\n'), undefined, ['awards'], 'mvp-race');
  }
  // trade rumours before the deadline: sometimes right, sometimes not
  if (wk >= 5 && wk <= 9) {
    const sellers = table.slice(-8).map(r => s.teams[r.id]);
    for (const t of sellers) {
      if (!chance(s, 0.12)) continue;
      const vets = Object.values(s.players).filter(p => p.team === t.id && p.status === 'A' && p.age >= 28 && p.ovr >= 80).sort(by(p => playerValue(s, p.id)));
      const p = vets[0]; if (!p) continue;
      const src = pick(s, ['a league source', 'a person with knowledge of the talks', 'an executive with another club', 'multiple reports']);
      news(s, `Rumour: ${t.nick} listening on ${p.last}`, `According to ${src}, the ${recordStr(t.record)} ${t.name} are taking calls on ${p.pos} ${p.name} ahead of the deadline.`, t.id, ['rumor', 'trades'], `rumor-${p.id}`);
    }
  }
}
export function awardsNews(s: GameState, list: [string, Player | undefined][]) {
  const lines = list.filter(([, p]) => p).map(([n, p]) => `${n}: ${p!.pos} ${p!.name}, ${p!.team ? s.teams[p!.team].nick : ''}`);
  if (lines.length) news(s, `${s.season} season awards`, lines.join('\n'), undefined, ['awards']);
}
