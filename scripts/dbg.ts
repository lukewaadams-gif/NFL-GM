import fs from 'node:fs';
import { assemblePack, newGame } from '../src/engine/init';
import { installHooks, simulateTo } from '../src/engine/season';
import { teamCapSummary, restructureOptions, releaseImpact, capYear } from '../src/engine/cap';
import { aiCapFix } from '../src/engine/freeagency';
const rd = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
const s = newGame(assemblePack(rd('pack_core.json'), rd('coaches.json'), rd('prospects_raw.json')), { userTeam: 'DAL', gmName: 'T', seed: 7 });
installHooks(s); for (const k in s.settings.auto) (s.settings.auto as any)[k] = 'staff'; s.settings.simStops = { trades: false, injuries: false, deadlines: false, people: false }; s.settings.canBeFired = false;
import { rolloverLeagueYear } from '../src/engine/freeagency';
let g = 0; while (s.date < '2027-03-10' && g++ < 20) simulateTo(s, '2027-03-10', 600);
console.log(s.date, 'before', teamCapSummary(s, 'BAL').space, 'capYear', capYear(s), 'season', s.season);
rolloverLeagueYear(s);
const cs = teamCapSummary(s, 'BAL'); console.log('after rollover', cs.space, 'limit', cs.limit, 'n', (cs as any).rosterCount, 'capYear', capYear(s), 'season', s.season);
aiCapFix(s, 'BAL', 6); console.log('after second fix', teamCapSummary(s, 'BAL').space);
{ const mine = Object.values(s.players).filter(p => p.team === 'BAL' && p.contract).sort((a, b) => b.contract!.apy - a.contract!.apy).slice(0, 4);
  for (const p of mine) { const r = restructureOptions(s, p.id); const im = releaseImpact(s, p.id); console.log('D', p.name, p.status, r.ok, r.reason, r.options?.map(o => o.capSavedNow.toFixed(1)).join(','), 'rel', im.ok, im.reason, im.savingsNow); } }
