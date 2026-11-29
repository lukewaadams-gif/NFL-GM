import fs from 'node:fs';
import { assemblePack, newGame } from '../src/engine/init';
import { installHooks, simulateTo } from '../src/engine/season';
import { rosterCounts } from '../src/engine/roster';
import { teamCapSummary } from '../src/engine/cap';
const rd = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
const s = newGame(assemblePack(rd('pack_core.json'), rd('coaches.json'), rd('prospects_raw.json')), { userTeam: 'DAL', gmName: 'T', seed: 7 });
installHooks(s); for (const k in s.settings.auto) (s.settings.auto as any)[k] = 'staff'; s.settings.simStops = { trades: false, injuries: false, deadlines: false, people: false }; s.settings.canBeFired = false;
for (const d of ['2027-03-09', '2027-03-12', '2027-04-20', '2027-05-01', '2027-08-30', '2027-09-02']) {
  let g = 0; while (s.date < d && g++ < 20) simulateTo(s, d, 600);
  const rows = Object.keys(s.teams).map(id => ({ id, c: rosterCounts(s, id), sp: teamCapSummary(s, id).space }));
  const tot = rows.map(r => r.c.active + r.c.ps);
  console.log(d, 'roster min/avg/max', Math.min(...tot), Math.round(tot.reduce((a, b) => a + b, 0) / 32), Math.max(...tot), '| cap space min', rows.sort((a, b) => a.sp - b.sp)[0].id, rows[0].sp.toFixed(1), 'over cap teams', rows.filter(r => r.sp < 0).length, '| smallest', rows.sort((a, b) => (a.c.active + a.c.ps) - (b.c.active + b.c.ps)).slice(0, 3).map(r => `${r.id}:${r.c.active + r.c.ps}`).join(' '), '| FA 75+:', Object.values(s.players).filter(p => p.status === 'FA' && p.ovr >= 75).length);
}
const txk: Record<string, number> = {}; for (const t of s.transactions) txk[t.kind] = (txk[t.kind] ?? 0) + 1; console.log(txk);
