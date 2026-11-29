import fs from 'node:fs';
import { assemblePack, newGame } from '../src/engine/init';
import { installHooks } from '../src/engine/season';
import { rosterProblems, rosterCounts } from '../src/engine/roster';
import { teamCapSummary } from '../src/engine/cap';
const rd = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
const s = newGame(assemblePack(rd('pack_core.json'), rd('coaches.json'), rd('prospects_raw.json')), { userTeam: 'CHI', gmName: 'T', seed: 7 });
installHooks(s);
for (const id in s.teams) { const p = rosterProblems(s, id); const c = rosterCounts(s, id); const cs = teamCapSummary(s, id); console.log(id, c.active, c.ps, c.ir, cs.space.toFixed(1), s.teams[id].offScheme, s.teams[id].defScheme, p.join(' | ')); }
