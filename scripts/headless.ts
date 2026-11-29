// Headless run of the whole prototype span: checks that a full season and offseason simulate without errors and prints sanity numbers.
import fs from 'node:fs';
import { assemblePack, newGame } from '../src/engine/init';
import { installHooks, simulateTo } from '../src/engine/season';
import { leagueTable } from '../src/engine/standings';
import { teamCapSummary } from '../src/engine/cap';
import { rosterCounts } from '../src/engine/roster';

const rd = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
const pack = assemblePack(rd('pack_core.json'), rd('coaches.json'), rd('prospects_raw.json'));
const team = process.argv[2] ?? 'CHI'; const until = process.argv[3] ?? '2027-09-09';
const t0 = Date.now();
const s = newGame(pack, { userTeam: team, gmName: 'Test GM', seed: Number(process.argv[4] ?? 7) });
installHooks(s);
for (const k in s.settings.auto) (s.settings.auto as any)[k] = 'staff';
s.settings.simStops = { trades: false, injuries: false, deadlines: false, people: false };
s.settings.canBeFired = false;
console.log('new game', Date.now() - t0, 'ms; players', Object.keys(s.players).length, 'prospects', Object.keys(s.prospects).length, 'coaches', Object.keys(s.coaches).length);
let last = s.date; let guard = 0;
while (s.date < until && s.phase !== 'DONE' && guard++ < 50) {
  const r = simulateTo(s, until, 600);
  if (s.date === last) { console.log('STUCK at', s.date, r.stopped); break; }
  last = s.date;
}
console.log('ended', s.date, s.phase, 'in', Date.now() - t0, 'ms');
const played = s.games.filter(g => g.played);
console.log('games played', played.length, 'avg pts/team', (played.reduce((a, g) => a + g.homeScore! + g.awayScore!, 0) / played.length / 2).toFixed(1));
const h = s.history.filter(x => x.season === 2026).sort((a, b) => b.w - a.w);
console.log('2026 best', h.slice(0, 5).map(x => `${x.team} ${x.w}-${x.l}${x.champion ? ' CHAMP' : ''}`).join(', '), '| worst', h.slice(-3).map(x => `${x.team} ${x.w}-${x.l}`).join(', '));
console.log('champion', h.find(x => x.champion)?.team, 'awards', s.awards.filter(a => a.name !== 'Pro Bowl').map(a => `${a.name}: ${a.pid ? s.players[a.pid]?.name : a.team}`).join(' | '));
const key = '2026'; const ps = Object.values(s.players);
const top = (k: string, n = 3) => ps.filter(p => p.stats[key]?.[k]).sort((a, b) => b.stats[key][k] - a.stats[key][k]).slice(0, n).map(p => `${p.name} ${p.stats[key][k]}`).join(', ');
console.log('pass yds', top('pyd'), '| rush', top('ryd'), '| rec', top('recyd'), '| sacks', top('sacks'));
const caps = Object.keys(s.teams).map(id => ({ id, sp: teamCapSummary(s, id).space, c: rosterCounts(s, id) }));
console.log('cap space min/max', caps.sort((a, b) => a.sp - b.sp)[0], caps[caps.length - 1].id, caps[caps.length - 1].sp.toFixed(1));
console.log('roster sizes', Math.min(...caps.map(c => c.c.active)), Math.max(...caps.map(c => c.c.active)), 'FA pool', ps.filter(p => p.status === 'FA').length);
console.log('trades', s.tradeLog.length, 'transactions', s.transactions.length, 'news', s.news.length, 'inbox', s.inbox.length);
console.log('user draft', s.draft?.log.filter(l => l.team === team).map(l => `${l.round}.${l.pick} ${s.players[l.pid]?.pos} ${s.players[l.pid]?.name}`).join('; '));
console.log('save size MB', (JSON.stringify(s).length / 1e6).toFixed(2));
void leagueTable;
