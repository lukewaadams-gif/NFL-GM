// Simulates a hands-on career (every task set to "you", all sim stops on) and reports why and how often the sim stops.
import fs from 'node:fs';
import { assemblePack, newGame } from '../src/engine/init';
import { installHooks, simulateTo, blocker, runDraftAuto } from '../src/engine/season';
import { aiRosterDay, rosterProblems } from '../src/engine/roster';
const rd = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
const s = newGame(assemblePack(rd('pack_core.json'), rd('coaches.json'), rd('prospects_raw.json')), { userTeam: process.argv[2] ?? 'KC', gmName: 'T', seed: 3 });
installHooks(s);
for (const k in s.settings.auto) (s.settings.auto as any)[k] = 'you';
const reasons: Record<string, number> = {}; let guard = 0; const until = process.argv[3] ?? '2027-09-09';
while (s.date < until && s.phase !== 'DONE' && guard++ < 3000) {
  const r = simulateTo(s, until, 600);
  const why = (r.stopped ?? 'none').replace(/[A-Z][a-z'.]+ [A-Z][A-Za-z'.-]+( (Jr|Sr|II|III)\.?)?/g, 'X').replace(/\d+/g, 'N'); reasons[why] = (reasons[why] ?? 0) + 1;
  const b = blocker(s);
  if (b) { if (s.draft && !s.draft.done) runDraftAuto(s); else if (s.gmProfile.fired) { s.gmProfile.fired = false; } else { aiRosterDay(s, s.userTeam); if (rosterProblems(s, s.userTeam).length) { console.log('UNRESOLVED', s.date, b); break; } } }
}
console.log('ended', s.date, s.phase, 'stops', guard);
for (const [k, v] of Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(v).padStart(4), k);
console.log('inbox kinds', Object.entries(s.inbox.reduce((a: any, m) => { a[m.kind] = (a[m.kind] ?? 0) + 1; return a; }, {})).map(([k, v]) => `${k}:${v}`).join(' '));
