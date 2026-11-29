import fs from 'node:fs';
import { assemblePack, newGame } from '../src/engine/init';
import * as season from '../src/engine/season';
import * as fa from '../src/engine/freeagency';
import * as trade from '../src/engine/trade';
import * as staffing from '../src/engine/staffing';
import * as roster from '../src/engine/roster';
import * as value from '../src/engine/value';
import * as prospects from '../src/engine/prospects';
import * as morale from '../src/engine/morale';
const rd = (f: string) => JSON.parse(fs.readFileSync(`public/data/${f}`, 'utf8'));
const s = newGame(assemblePack(rd('pack_core.json'), rd('coaches.json'), rd('prospects_raw.json')), { userTeam: 'CHI', gmName: 'T', seed: 7 });
season.installHooks(s);
for (const k in s.settings.auto) (s.settings.auto as any)[k] = 'staff';
s.settings.simStops = { trades: false, injuries: false, deadlines: false, people: false }; s.settings.canBeFired = false;
const T: Record<string, number> = {};
const time = (name: string, f: () => void) => { const t = performance.now(); f(); T[name] = (T[name] ?? 0) + performance.now() - t; };
const stages: [string, string][] = [['season', '2027-01-10'], ['playoffs', '2027-03-09'], ['FA', '2027-04-21'], ['draft+', '2027-06-01']];
for (const [name, until] of stages) {
  for (const k in T) delete T[k];
  const t0 = performance.now(); let days = 0;
  while (s.date < until) {
    time('trades', () => { trade.respondToProposals(s); if (trade.tradeWindowOpen(s)) trade.aiTradeDay(s); });
    time('fa', () => fa.faDaily(s)); time('staff', () => staffing.staffingDaily(s)); time('waivers', () => roster.processWaivers(s));
    time('declare', () => prospects.declareAndTrim(s));
    if (new Date(s.date + 'T12:00:00Z').getUTCDay() === 2) { time('rosterDay', () => { for (const id in s.teams) roster.aiRosterDay(s, id); }); time('needs', () => { value.invalidateValueCache(s); for (const id in s.teams) { value.teamNeeds(s, id); value.teamStrategy(s, id); } }); time('morale', () => morale.weeklyMorale(s)); }
    time('advanceDay(all)', () => season.advanceDay(s)); days++;
  }
  console.log(name, days, 'days', Math.round(performance.now() - t0), 'ms', Object.entries(T).map(([k, v]) => `${k}=${Math.round(v)}`).join(' '));
}
