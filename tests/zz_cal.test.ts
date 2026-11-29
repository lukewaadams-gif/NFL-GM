import { it } from 'vitest';
import { makeState } from '/home/user/nfl-gm/tests/trade.test';
import { playerValue, pickValue, teamNeeds, teamStrategy, teamCapSpace, teamPlayers, projectedWinPct } from '/home/user/nfl-gm/src/engine/value';
import { evaluateTrade, makeItWork, tradeBlockers } from '/home/user/nfl-gm/src/engine/trade';
it('cal', () => {
  const s = makeState();
  const all = Object.values(s.players).filter(p => p.team).map(p => ({ p, v: playerValue(s, p.id) })).sort((a, b) => b.v - a.v);
  const show = (x: any) => `${x.p.pos} ${x.p.name} ${x.p.ovr}/${x.p.pot} age${x.p.age} apy${x.p.contract?.apy} yrs${x.p.contract?.years.length} => ${x.v}`;
  console.log(all.slice(0, 25).map(show).join('\n'));
  console.log('...'); console.log(all.slice(-8).map(show).join('\n'));
  const q = [0.5, 0.75, 0.9, 0.97].map(f => all[Math.floor(all.length * (1 - f))].v); console.log('quantiles 50/75/90/97', q, 'neg', all.filter(x => x.v < 0).length, 'n', all.length);
  for (const pos of ['QB', 'WR', 'EDGE', 'RB', 'OG', 'K']) console.log(pos, all.filter(x => x.p.pos === pos).slice(0, 4).map(x => `${x.p.name} ${x.p.ovr} ${x.p.age} ${x.v}`).join(' | '));
  for (const o of [70, 75, 80, 85, 90]) { const xs = all.filter(x => x.p.ovr === o && x.p.age >= 26 && x.p.age <= 29).map(x => x.v).sort((a, b) => a - b); console.log('ovr', o, 'median', xs[Math.floor(xs.length / 2)], xs.length); }
  console.log('picks R1..R7 ARI/KC', [1, 2, 3, 4, 5, 6, 7].map(r => pickValue(s, { season: 2027, round: r, orig: 'TB' }) + '/' + pickValue(s, { season: 2028, round: r, orig: 'TB' })).join(' '));
  const st: any = {}; for (const t in s.teams) { teamNeeds(s, t); st[t] = teamStrategy(s, t) + ' ' + projectedWinPct(s, t).toFixed(2); } console.log(JSON.stringify(st));
  console.log('needs DAL', JSON.stringify(s.teams.DAL.needs));
  const target = teamPlayers(s, 'NYG').filter(p => p.status === 'A' && !p.inj && !p.contract?.ntc).sort((a, b) => playerValue(s, b.id, 'NYG') - playerValue(s, a.id, 'NYG'))[3];
  console.log(target.name, target.ovr, playerValue(s, target.id, 'NYG'), teamCapSpace(s, 'DAL'), teamCapSpace(s, 'NYG'));
  const low: any = { id: 'a', date: s.date, from: 'DAL', to: 'NYG', give: [{ t: 'pick', season: 2027, round: 7, orig: 'DAL' }], get: [{ t: 'player', pid: target.id }], status: 'draft' };
  console.log(tradeBlockers(s, low), JSON.stringify(makeItWork(s, low).alternatives.map(a => a.text)));
});
