import type { GameState, Team, OwnerGoal, TeamFinance, Game } from './types';
import { rand, randInt, nextId } from './rng';
import { clamp, round } from './util';
import { msg, news, requestStop } from './inbox';
import { conferenceSeeds } from './standings';

const NATIONAL_MEDIA = 432;   // $M per club per year (national TV and shared revenue), paid evenly
const LOCAL_BASE = 55;        // local media, sponsorship and other local revenue at market size 3

export function initFinance(t: Team, cap: number): TeamFinance {
  const price = round(95 + t.market * 14 + t.fanLoyalty * 0.35, 0);
  return {
    ticketPrice: price, cashBudget: round(cap * (0.93 + t.owner.spending / 99 * 0.2), 1), scoutingCollege: 3, scoutingPro: 1.5, staffBudget: 6,
    season: { gate: 0, media: 0, merch: 0, playoff: 0, playerCash: 0, staffCash: 0, scouting: 0, other: 0, attendance: 0, homeGames: 0 },
    history: [], fanInterest: Math.round(clamp(45 + t.fanLoyalty * 0.4, 30, 95)),
  };
}
export const fairTicketPrice = (t: Team) => round(95 + t.market * 14 + t.fanLoyalty * 0.35 + (t.finance.fanInterest - 60) * 0.8, 0);

/** Gate for one home game: attendance falls when the price is above what interest supports. */
export function homeGameRevenue(s: GameState, g: Game) {
  const t = s.teams[g.home]; const f = t.finance;
  const fair = fairTicketPrice(t);
  const demand = clamp(0.72 + f.fanInterest / 250 + t.fanLoyalty / 500 - Math.max(0, (f.ticketPrice - fair) / fair) * 0.9 + (g.type !== 'REG' ? 0.2 : 0), 0.45, 1);
  const att = Math.round(t.stadiumCapacity * demand);
  g.attendance = att;
  const gate = att * f.ticketPrice * (g.type !== 'REG' ? 1.6 : 1) / 1e6;
  f.season.gate += gate; f.season.attendance += att; f.season.homeGames++;
  f.season.merch += att * 22 / 1e6 * (0.8 + f.fanInterest / 200);
  if (g.type !== 'REG') f.season.playoff += gate * 0.5;
}
export function weeklyFinance(s: GameState) {
  for (const t of Object.values(s.teams)) {
    const f = t.finance; const r = t.record; const gp = r.w + r.l + r.t;
    f.season.media += (NATIONAL_MEDIA + LOCAL_BASE * (0.55 + t.market * 0.15)) / 52;
    f.season.scouting += (f.scoutingCollege + f.scoutingPro) / 52;
    f.season.other += (95 + t.market * 9) / 52;   // stadium, operations, front office
    let staffPay = 0; for (const id of [t.hc, t.oc, t.dc, t.stc]) staffPay += s.coaches[id ?? '']?.contract.salary ?? 0;
    for (const id of [t.scout, t.trainer, t.strength, t.doctor]) staffPay += s.staff[id ?? '']?.contract.salary ?? 0;
    f.season.staffCash += (staffPay + 14) / 52;   // +14 for assistants not modelled individually
    if (gp >= 2) { const target = 35 + ((r.w + r.t / 2) / gp) * 50 + t.fanLoyalty * 0.12 + (r.streak >= 3 ? 4 : r.streak <= -3 ? -4 : 0); f.fanInterest = Math.round(clamp(f.fanInterest + (target - f.fanInterest) * 0.12, 5, 100)); }
  }
}
export function financeTotals(f: TeamFinance) {
  const s = f.season; const revenue = s.gate + s.media + s.merch + s.playoff; const expenses = s.playerCash + s.staffCash + s.scouting + s.other;
  return { revenue, expenses, profit: revenue - expenses };
}
export function closeFinanceYear(s: GameState, year: number) {
  for (const t of Object.values(s.teams)) {
    const f = t.finance; const tot = financeTotals(f);
    f.history.push({ year, revenue: round(tot.revenue, 1), expenses: round(tot.expenses, 1), profit: round(tot.profit, 1), attendance: f.season.attendance });
    f.season = { gate: 0, media: 0, merch: 0, playoff: 0, playerCash: 0, staffCash: 0, scouting: 0, other: 0, attendance: 0, homeGames: 0 };
    f.cashBudget = round((s.capByYear[String(year + 1)] ?? 320) * (0.93 + t.owner.spending / 99 * 0.2), 1);
  }
}

/** Rank of a team's talent 1-32 (used to set realistic expectations). */
const TR = new WeakMap<GameState, { date: string; rank: Record<string, number> }>();
export function talentRank(s: GameState, teamId: string): number {
  const c = TR.get(s); if (c && c.date === s.date && c.rank[teamId]) return c.rank[teamId];
  const by: Record<string, number[]> = {}; for (const p of Object.values(s.players)) if (p.team && p.status !== 'PS') (by[p.team] ??= []).push(p.ovr * (p.pos === 'QB' ? 1.35 : 1));
  const sc: Record<string, number> = {}; for (const id in s.teams) sc[id] = (by[id] ?? []).sort((a, b) => b - a).slice(0, 30).reduce((a, b) => a + b, 0);
  const rank: Record<string, number> = {}; for (const id in s.teams) { let r = 1; for (const o in s.teams) if (o !== id && sc[o] > sc[id]) r++; rank[id] = r; }
  TR.set(s, { date: s.date, rank }); return rank[teamId];
}
function talentRankSlow(s: GameState, teamId: string): number {
  const score = (id: string) => { const ps = Object.values(s.players).filter(p => p.team === id && p.status !== 'PS').map(p => p.ovr * (p.pos === 'QB' ? 1.35 : 1)).sort((a, b) => b - a).slice(0, 30); return ps.reduce((a, b) => a + b, 0); };
  const mine = score(teamId); let rank = 1; for (const id in s.teams) if (id !== teamId && score(id) > mine) rank++;
  return rank;
}
/** Owner sets a mix of this-season and multi-year goals shaped by his patience and the roster he sees. */
export function generateGoals(s: GameState, teamId: string): OwnerGoal[] {
  const t = s.teams[teamId]; const rank = talentRank(s, teamId); const y = s.season; const o = t.owner;
  const g = (text: string, kind: OwnerGoal['kind'], target: number, byYear: number, weight: number): OwnerGoal => ({ id: nextId(s, 'g'), text, kind, target, byYear, weight, status: 'open' });
  const goals: OwnerGoal[] = [];
  const impatient = o.patience < 45;
  if (rank <= 6) goals.push(g(`Reach the conference championship game this season`, 'playoffs', 3, y, 3), g(`Win the Super Bowl by ${y + 2}`, 'title', 1, y + 2, 2));
  else if (rank <= 14) goals.push(g(`Make the playoffs this season`, 'playoffs', 1, y, 3), g(`Win the division by ${y + 1}`, 'division', 1, y + 1, 2));
  else if (rank <= 24) goals.push(g(impatient ? `Make the playoffs this season` : `Finish with a winning record this season`, impatient ? 'playoffs' : 'wins', impatient ? 1 : 9, y, 3), g(`Make the playoffs by ${y + 1}`, 'playoffs', 1, y + 1, 2));
  else goals.push(g(impatient ? `Win at least 8 games this season` : `Win at least 6 games this season`, 'wins', impatient ? 8 : 6, y, 2.5), g(`Make the playoffs by ${y + 2}`, 'playoffs', 1, y + 2, 2));
  if (o.spending < 50) goals.push(g(`Keep cash spending on players under the budget`, 'payroll', 0, y, 1.5));
  else goals.push(g(`Sign or draft a player rated 85+ by ${y + 1}`, 'star', 85, y + 1, 1));
  if (rank > 16) goals.push(g(`Get younger: average age of the starters under 27.0 by ${y + 1}`, 'youth', 27, y + 1, 1));
  goals.push(g(`Draft well: at least two of your ${y + 1} draft picks start a game by ${y + 2}`, 'draft', 2, y + 2, 1));
  return goals;
}

function playoffDepth(s: GameState, teamId: string): number {   // 0 none, 1 made playoffs, 2 won a game, 3 conf title game, 4 Super Bowl, 5 champion
  let d = 0;
  for (const g of s.games) {
    if (g.season !== s.season || g.type === 'REG' || !g.played || (g.home !== teamId && g.away !== teamId)) continue;
    const won = (g.home === teamId) === (g.homeScore! > g.awayScore!);
    const lvl = { WC: 1, DIV: 2, CON: 3, SB: 4 }[g.type as 'WC' | 'DIV' | 'CON' | 'SB'];
    d = Math.max(d, lvl + (g.type === 'SB' && won ? 1 : 0), g.type === 'WC' && won ? 2 : 0, g.type === 'DIV' && won ? 3 : 0, g.type === 'CON' && won ? 4 : 0);
  }
  return d;
}
export function updateGoalProgress(s: GameState, teamId: string, final = false) {
  const t = s.teams[teamId]; const r = t.record;
  const pd = playoffDepth(s, teamId);
  const divWinner = conferenceSeeds(s, t.conf).slice(0, 4).some(x => x.id === teamId);
  for (const g of t.goals) {
    if (g.status !== 'open') continue;
    let met = false, text = '';
    if (g.kind === 'wins') { met = r.w >= g.target; text = `${r.w} wins so far`; }
    else if (g.kind === 'playoffs') { met = pd >= g.target; text = pd ? 'In the playoffs' : `${r.w}-${r.l}`; }
    else if (g.kind === 'division') { met = final && divWinner; text = divWinner ? 'Leading the division' : 'Not leading the division'; }
    else if (g.kind === 'title') { met = pd >= 5; text = pd >= 4 ? 'Reached the Super Bowl' : ''; }
    else if (g.kind === 'payroll') { const over = t.finance.season.playerCash - t.finance.cashBudget; met = final && over <= 0; text = over > 0 ? `Over budget by $${over.toFixed(1)}M` : 'Within budget'; }
    else if (g.kind === 'star') { const star = Object.values(s.players).some(p => p.team === teamId && p.ovr >= g.target && (p.acquired ?? '') >= `${s.meta.season}`); met = star; text = star ? 'Done' : 'Not yet'; }
    else if (g.kind === 'youth') { const st = Object.values(s.players).filter(p => p.team === teamId && p.status === 'A').sort((a, b) => b.ovr - a.ovr).slice(0, 22); const age = st.reduce((a, p) => a + p.age, 0) / Math.max(st.length, 1); met = final && age < g.target; text = `Currently ${age.toFixed(1)}`; }
    else if (g.kind === 'draft') { const n = Object.values(s.players).filter(p => p.team === teamId && p.draft?.year === s.meta.season + 1 && (p.stats[String(s.season)]?.gs ?? 0) > 0).length; met = n >= g.target; text = `${n} so far`; }
    g.progress = text;
    if (met) g.status = 'met'; else if (final && g.byYear <= s.season) g.status = 'failed';
  }
}

export const jobSecurityLabel = (v: number) => (v >= 80 ? 'Untouchable' : v >= 62 ? 'Secure' : v >= 45 ? 'Stable' : v >= 28 ? 'Warm Seat' : 'Hot Seat');
/** Job security 0-100 from goal results, owner patience and recent record. */
export function jobSecurity(s: GameState): number {
  const t = s.teams[s.userTeam]; let score = 55 + (t.owner.patience - 50) * 0.3 + (s.gmProfile.reputation - 50) * 0.3;
  for (const g of t.goals) score += g.status === 'met' ? 9 * g.weight : g.status === 'failed' ? -11 * g.weight : 0;
  const r = t.record; const gp = r.w + r.l + r.t; if (gp >= 6) score += ((r.w + r.t / 2) / gp - 0.5) * 40;
  return Math.round(clamp(score, 0, 100));
}

/** End-of-season owner review: grades the year, adjusts reputation, and may fire the GM. */
export function seasonReview(s: GameState) {
  for (const id in s.teams) updateGoalProgress(s, id, true);
  const t = s.teams[s.userTeam]; const sec = jobSecurity(s); const pd = playoffDepth(s, t.id);
  const due = t.goals.filter(g => g.byYear <= s.season);
  const met = due.filter(g => g.status === 'met').length;
  const grade = sec >= 85 ? 'A' : sec >= 70 ? 'B' : sec >= 52 ? 'C' : sec >= 35 ? 'D' : 'F';
  const gp = s.gmProfile;
  gp.reputation = Math.round(clamp(gp.reputation + (sec - 55) * 0.25 + pd * 2, 1, 99));
  gp.history.push({ season: s.season, team: t.id, w: t.record.w, l: t.record.l, t: t.record.t, playoff: ['', 'Wild Card', 'Divisional', 'Conference', 'Super Bowl', 'Champion'][pd] || null, ownerGrade: grade });
  const lines = due.map(g => `• ${g.text}: ${g.status === 'met' ? 'met' : 'not met'}`).join('\n');
  let body = `${t.owner.name} has reviewed the ${s.season} season (${t.record.w}-${t.record.l}${t.record.t ? '-' + t.record.t : ''}).\n\nGoals due this year: ${met} of ${due.length} met.\n${lines}\n\nGrade: ${grade}. Job security: ${jobSecurityLabel(sec)}.`;
  const fireRisk = sec < 30 ? (30 - sec) / 30 * (1.1 - t.owner.patience / 120) : 0;
  if (s.settings.canBeFired && s.settings.role !== 'OWNER_GM' && rand(s) < fireRisk) {
    gp.fired = true; gp.history[gp.history.length - 1].fired = true;
    body += `\n\n"We are going in a different direction." You have been relieved of your duties as general manager.`;
    news(s, `${t.nick} fire general manager ${gp.name}`, `${t.owner.name} dismissed ${gp.name} after a ${t.record.w}-${t.record.l} season.`, t.id, ['front-office']);
  } else if (sec < 35) body += `\n\n"I expect clear improvement next season."`;
  msg(s, 'owner', t.owner.name, `Season review: grade ${grade}`, body, { screen: 'owner' }, true);
  requestStop(s, 'people', gp.fired ? 'You have been fired' : 'The owner has reviewed your season', { screen: 'owner' });
  // open goals carry over; add new short-term goals for next season
  t.goals = t.goals.filter(g => g.status === 'open');
}
/** Teams that would hire a fired GM: those whose own seasons went badly. */
export function jobOffers(s: GameState): string[] {
  return Object.values(s.teams).filter(t => t.id !== s.userTeam).sort((a, b) => (a.record.w - b.record.w) || (a.owner.patience - b.owner.patience)).slice(0, 3 + (s.gmProfile.reputation > 60 ? 2 : 0)).map(t => t.id);
}
export { randInt }; void talentRankSlow;
