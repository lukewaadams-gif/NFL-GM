import type { GameState, Game, GameBox, Player, SeasonStatLine, Phase } from './types';
import { addDays, by, fmtDate, weekday } from './util';
import { simulateGame } from './sim/game';
import { autoDepth } from './depth';
import { applyResult, conferenceSeeds, recordStr, leagueTable } from './standings';
import { eventOn } from './calendar';
import { msg, news, tx, requestStop, teamName } from './inbox';
import { aiRosterDay, applyInjury, healInjuries, processWaivers, rosterProblems, inRegularSeason, trimRoster, rosterCounts, LIMITS } from './roster';
import { weeklyMorale, weeklyIncidents, checkHoldouts } from './morale';
import { weeklyDevelopment, offseasonDevelopment } from './development';
import { weeklyFinance, homeGameRevenue, updateGoalProgress, seasonReview, closeFinanceYear, generateGoals } from './owner';
import { refreshScouting, autoBoard, autoAllocate } from './scouting';
import { respondToProposals, aiTradeDay, tradeWindowOpen, capHooks } from './trade';
import { applyTradeCap, cashPaid, capYear, teamCapSummary } from './cap';
import { invalidateValueCache, teamNeeds, teamStrategy } from './value';
import { faDaily, openTagWindow, aiResignOwn, rolloverLeagueYear, aiOffseasonFill, fifthYearDecisions, aiCapFix } from './freeagency';
import { staffingDaily, coachingCarousel, staffContractsTick } from './staffing';
import { declareAndTrim } from './prospects';
import { startDraft, advanceDraft, udfaPhase, draftGrades, clearDraftClass, draftHooks } from './draft';
import { rookieContract } from './cap';
import { releasePlayer } from './roster';
import { weeklyNews, gameRecap, awardsNews } from './newsgen';
import { setOvrWeights } from './ratings';
import { weeklyInbox } from './inboxgen';

/** Wire the modules together. Call once after creating or loading a game. */
export function installHooks(s: GameState) {
  setOvrWeights(s.meta);
  capHooks.onTrade = (st, pid, _from, _to, paidDown) => { applyTradeCap(st, pid, { paidDown }); };
  capHooks.onRelease = (st, pid) => { releasePlayer(st, pid, { quiet: false }); };
  draftHooks.rookieContract = (st, overall, year) => rookieContract(st, overall, year);
}

const STAT_SKIP = new Set(['fgLong']);
function addLine(into: SeasonStatLine, line: SeasonStatLine) { for (const k in line) { if (STAT_SKIP.has(k)) into[k] = Math.max(into[k] ?? 0, line[k]); else into[k] = (into[k] ?? 0) + line[k]; } }

/** Play one scheduled game and apply everything that follows from it. */
export function playGame(s: GameState, g: Game) {
  for (const id of [g.home, g.away]) autoDepth(s, id);
  const user = g.home === s.userTeam || g.away === s.userTeam;
  const box: GameBox = simulateGame(s, g, { keepPbp: user || g.type !== 'REG' });
  const key = g.type === 'REG' ? String(g.season) : `${g.season}P`;
  for (const pid in box.players) {
    const p = s.players[pid]; if (!p) continue;
    addLine((p.stats[key] ??= {}), box.players[pid]);
    if (p.team === s.userTeam || g.type !== 'REG') { (p.gameLog ??= []).push({ gid: g.id, week: g.week, opp: p.team === g.home ? g.away : '@' + g.home, line: box.players[pid] }); if (p.gameLog.length > 40) p.gameLog.shift(); }
  }
  for (const inj of box.injuries ?? []) applyInjury(s, inj.pid, inj.desc, adjustWeeks(s, inj.pid, inj.weeks));
  applyResult(s, g);
  homeGameRevenue(s, g);
  gameRecap(s, g, box);
  if (!user && g.type === 'REG') { g.box = { team: box.team, players: {}, scoring: box.scoring, potg: box.potg }; }   // keep saves small: full box scores only for the user's games and the playoffs
  if (user) {
    const mine = g.home === s.userTeam; const won = (g.homeScore! > g.awayScore!) === mine; const tie = g.homeScore === g.awayScore;
    const opp = mine ? g.away : g.home;
    msg(s, 'news', 'Game Report', `${tie ? 'Tie' : won ? 'Win' : 'Loss'}: ${s.teams[s.userTeam].nick} ${mine ? g.homeScore : g.awayScore}, ${s.teams[opp].nick} ${mine ? g.awayScore : g.homeScore}`, (box.scoring ?? []).slice(0, 14).join('\n') || 'Final.', { screen: 'game', params: { id: g.id } });
  }
}
function adjustWeeks(s: GameState, pid: string, weeks: number): number {
  const p = s.players[pid]; const t = p?.team ? s.teams[p.team] : undefined; const str = t ? s.staff[t.strength ?? ''] : undefined;
  const prev = str ? (str.ratings.prevLegs + str.ratings.prevArms + str.ratings.prevBack + str.ratings.prevOther) / 4 : 50;
  return weeks >= 20 ? weeks : Math.max(1, Math.round(weeks * (1 - (prev - 55) / 400)));
}

// ------------------------------------------------------------------------------------------------ playoffs
const PO_DATES: Record<string, string[]> = { WC: ['2027-01-16', '2027-01-16', '2027-01-17', '2027-01-17', '2027-01-17', '2027-01-18'], DIV: ['2027-01-23', '2027-01-23', '2027-01-24', '2027-01-24'], CON: ['2027-01-31', '2027-01-31'], SB: ['2027-02-14'] };
function mkGame(s: GameState, type: Game['type'], i: number, home: string, away: string): Game {
  const d = PO_DATES[type][i] ?? PO_DATES[type][0];
  return { id: `${s.season}_${type}_${away}_${home}`, season: s.season, week: 18 + ({ WC: 1, DIV: 2, CON: 3, SB: 4 } as any)[type], date: d, home, away, type, played: false };
}
export function startPlayoffs(s: GameState) {
  s.phase = 'PLAYOFFS';
  for (const conf of ['AFC', 'NFC']) {
    const seeds = conferenceSeeds(s, conf).slice(0, 7);
    seeds.forEach((r, i) => { s.teams[r.id].playoffSeed = i + 1; });
    [[1, 6], [2, 5], [3, 4]].forEach(([a, b], i) => s.games.push(mkGame(s, 'WC', (conf === 'AFC' ? 0 : 3) + i, seeds[a].id, seeds[b].id)));
  }
  for (const t of Object.values(s.teams)) if (!t.playoffSeed) t.eliminated = true;
  s.games.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const u = s.teams[s.userTeam];
  news(s, 'Playoff field is set', ['AFC', 'NFC'].map(c => `${c}: ` + conferenceSeeds(s, c).slice(0, 7).map((r, i) => `${i + 1}. ${s.teams[r.id].nick} (${r.w}-${r.l})`).join(', ')).join('\n'), undefined, ['playoffs']);
  msg(s, 'league', 'League Office', u.playoffSeed ? `You are in: No. ${u.playoffSeed} seed` : 'Season over: no playoffs', u.playoffSeed ? `The ${u.name} finished ${recordStr(u.record)} and enter the playoffs as the No. ${u.playoffSeed} seed in the ${u.conf}.` : `The ${u.name} finished ${recordStr(u.record)} and missed the playoffs.`, { screen: 'standings' }, true);
}
const winnerOf = (g: Game) => (g.homeScore! > g.awayScore! ? g.home : g.away);
function advancePlayoffs(s: GameState) {
  const po = (type: string) => s.games.filter(g => g.season === s.season && g.type === type);
  const done = (type: string) => po(type).length > 0 && po(type).every(g => g.played);
  const seedOf = (id: string) => s.teams[id].playoffSeed ?? 9;
  if (done('WC') && !po('DIV').length) {
    ['AFC', 'NFC'].forEach((conf, ci) => {
      const alive = [conferenceSeeds(s, conf)[0].id, ...po('WC').filter(g => s.teams[g.home].conf === conf).map(winnerOf)].sort((a, b) => seedOf(a) - seedOf(b));
      s.games.push(mkGame(s, 'DIV', ci * 2, alive[0], alive[3]), mkGame(s, 'DIV', ci * 2 + 1, alive[1], alive[2]));
    });
  } else if (done('DIV') && !po('CON').length) {
    ['AFC', 'NFC'].forEach((conf, ci) => { const w = po('DIV').filter(g => s.teams[g.home].conf === conf).map(winnerOf).sort((a, b) => seedOf(a) - seedOf(b)); s.games.push(mkGame(s, 'CON', ci, w[0], w[1])); });
  } else if (done('CON') && !po('SB').length) {
    const w = po('CON').map(winnerOf); const afc = w.find(id => s.teams[id].conf === 'AFC')!, nfc = w.find(id => s.teams[id].conf === 'NFC')!;
    s.games.push(mkGame(s, 'SB', 0, nfc, afc));
  }
  s.games.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
function closeSeason(s: GameState) {
  const sb = s.games.find(g => g.season === s.season && g.type === 'SB' && g.played);
  const champ = sb ? winnerOf(sb) : null;
  const lv: Record<string, string | null> = {};
  for (const g of s.games) if (g.season === s.season && g.type !== 'REG' && g.played) for (const id of [g.home, g.away]) { const order = ['WC', 'DIV', 'CON', 'SB']; if (!lv[id] || order.indexOf(g.type) > order.indexOf(lv[id]!)) lv[id] = g.type; }
  for (const t of Object.values(s.teams)) s.history.push({ team: t.id, season: s.season, w: t.record.w, l: t.record.l, t: t.record.t, playoff: lv[t.id] ?? null, champion: t.id === champ });
  if (champ) { s.awards.push({ season: s.season, name: 'Super Bowl champion', team: champ }); news(s, `${s.teams[champ].name} win the Super Bowl`, `The ${s.teams[champ].name} are champions, beating the ${teamName(s, sb!.home === champ ? sb!.away : sb!.home)} ${Math.max(sb!.homeScore!, sb!.awayScore!)}-${Math.min(sb!.homeScore!, sb!.awayScore!)}.`, champ, ['playoffs']); }
}

function awards(s: GameState) {
  const key = String(s.season); const ps = Object.values(s.players).filter(p => p.stats[key]?.g);
  const best = (f: (p: Player) => number, filter: (p: Player) => boolean = () => true) => ps.filter(filter).sort(by(f))[0];
  const st = (p: Player) => p.stats[key];
  const wins = (p: Player) => (p.team ? s.teams[p.team] : undefined)?.record.w ?? 8;
  const mvp = best(p => (st(p).pyd ?? 0) / 25 + (st(p).ptd ?? 0) * 4 - (st(p).int ?? 0) * 2 + (st(p).ryd ?? 0) / 10 + (st(p).rtd ?? 0) * 6 + wins(p) * 6, p => p.pos === 'QB');
  const opoy = best(p => (st(p).ryd ?? 0) + (st(p).recyd ?? 0) + ((st(p).rtd ?? 0) + (st(p).rectd ?? 0)) * 20, p => p.pos !== 'QB');
  const dpoy = best(p => (st(p).sacks ?? 0) * 6 + (st(p).tfl ?? 0) * 2 + (st(p).ints ?? 0) * 7 + (st(p).pd ?? 0) * 1.5 + (st(p).tkl ?? 0) * 0.35 + (st(p).ff ?? 0) * 4, p => ['EDGE', 'DT', 'LB', 'CB', 'S'].includes(p.pos));
  const oroy = best(p => (st(p).pyd ?? 0) / 20 + (st(p).ryd ?? 0) / 8 + (st(p).recyd ?? 0) / 8 + ((st(p).ptd ?? 0) + (st(p).rtd ?? 0) + (st(p).rectd ?? 0)) * 5, p => p.draft?.year === s.season && ['QB', 'RB', 'WR', 'TE'].includes(p.pos));
  const droy = best(p => (st(p).sacks ?? 0) * 6 + (st(p).ints ?? 0) * 7 + (st(p).tkl ?? 0) * 0.4 + (st(p).pd ?? 0) * 1.5, p => p.draft?.year === s.season && ['EDGE', 'DT', 'LB', 'CB', 'S'].includes(p.pos));
  const list: [string, Player | undefined][] = [['Most Valuable Player', mvp], ['Offensive Player of the Year', opoy], ['Defensive Player of the Year', dpoy], ['Offensive Rookie of the Year', oroy], ['Defensive Rookie of the Year', droy]];
  for (const [name, p] of list) if (p) s.awards.push({ season: s.season, name, pid: p.id, team: p.team ?? undefined });
  // Pro Bowl nods (used for fifth-year option tiers): the best few at each position
  const groups: Record<string, number> = { QB: 6, RB: 6, WR: 8, TE: 4, OT: 6, OG: 6, C: 4, EDGE: 6, DT: 6, LB: 6, CB: 8, S: 6, K: 2, P: 2 };
  for (const pos in groups) for (const p of ps.filter(x => x.pos === pos && (st(x).snaps ?? 0) > 400 || (pos === 'K' || pos === 'P') && x.pos === pos).sort(by(x => x.ovr)).slice(0, groups[pos])) s.awards.push({ season: s.season, name: 'Pro Bowl', pid: p.id, team: p.team ?? undefined });
  awardsNews(s, list);
}

// ------------------------------------------------------------------------------------------------ calendar events
function handleEvent(s: GameState, key: string) {
  const u = s.teams[s.userTeam];
  switch (key) {
    case 'tradeDeadline': news(s, 'Trade deadline passes', 'No more trades can be made until the new league year.', undefined, ['trades']); break;
    case 'seasonEnd': break;
    case 'blackMonday': startPlayoffs(s); coachingCarousel(s); break;
    case 'offseason': {
      closeSeason(s); awards(s); s.phase = 'POSTSEASON';
      seasonReview(s);
      const changes = offseasonDevelopment(s);
      if (changes.length) msg(s, 'scouting', 'Player Development', 'Offseason development report', changes.slice(0, 20).map(c => `${c.delta > 0 ? '+' : ''}${c.delta} ${s.players[c.pid].pos} ${s.players[c.pid].name} (now ${s.players[c.pid].ovr})`).join('\n'), { screen: 'roster' });
      for (const id in s.teams) { autoDepth(s, id); s.teams[id].needs = teamNeeds(s, id); s.teams[id].strategy = teamStrategy(s, id); }
      for (const id in s.teams) for (const g of generateGoals(s, id).filter(g => g.byYear === s.season).map(g => ({ ...g, byYear: s.season + 1, text: g.text }))) if (!s.teams[id].goals.some(x => x.kind === g.kind && x.byYear === g.byYear)) s.teams[id].goals.push(g);
      break;
    }
    case 'tagWindow': s.phase = 'TAGS'; openTagWindow(s); aiResignOwn(s); break;
    case 'combine': msg(s, 'scouting', 'Head Scout', 'Scouting combine week', 'Measurables for the invited prospects will be in by the end of the week and will sharpen every report.', { screen: 'scouting' }); break;
    case 'tagDeadline': break;
    case 'tampering': aiResignOwn(s); break;
    case 'leagueYear': {
      closeFinanceYear(s, s.season); staffContractsTick(s);
      rolloverLeagueYear(s); s.phase = 'FREE_AGENCY'; s.flags.faOpened = s.date;
      if (s.settings.auto.scouting === 'staff') { autoAllocate(s); }
      break;
    }
    case 'visits': s.phase = 'PRE_DRAFT'; msg(s, 'scouting', 'Head Scout', 'Pre-draft visits are open', 'You may bring in up to 30 prospects before the draft. A visit sharpens the personality read and gets a medical grade from the team doctor.', { screen: 'scouting' }); for (const id in s.teams) if (id !== s.userTeam) aiOffseasonFill(s, id, 70); break;
    case 'draft': {
      s.phase = 'DRAFT'; if (!s.scouting.board.length || s.settings.auto.scouting === 'staff') autoBoard(s);
      startDraft(s, s.season);
      msg(s, 'draft', 'League Office', `The ${s.season} NFL Draft is under way`, `Open the Draft Room to make your picks. ${s.settings.auto.draft === 'staff' ? 'Your staff will draft from your board.' : ''}`, { screen: 'draft' }, true);
      if (s.settings.auto.draft === 'staff') runDraftAuto(s);
      break;
    }
    case 'udfa': { if (s.draft && !s.draft.done) runDraftAuto(s); s.phase = 'POST_DRAFT'; break; }
    case 'fifthYear': fifthYearDecisions(s); break;
    case 'june1': break;
    case 'camp': { s.phase = 'CAMP'; checkHoldouts(s); for (const id in s.teams) if (id !== s.userTeam) aiOffseasonFill(s, id, 88); break; }
    case 'cutdown': {
      for (const id in s.teams) if (id !== s.userTeam || s.settings.auto.rosterMoves === 'staff') cutTo53(s, id);
      const c = rosterCounts(s, s.userTeam);
      if (c.active > LIMITS.active) { msg(s, 'league', 'League Office', `Cutdown day: ${c.active - LIMITS.active} moves needed`, `Rosters must be at 53 by 4 PM ET today. You have ${c.active}.`, { screen: 'roster' }, true); requestStop(s, 'deadlines', 'Roster cutdown to 53', { screen: 'roster' }); }
      break;
    }
    case 'practiceSquads': if (rosterCounts(s, s.userTeam).active > LIMITS.active) cutTo53(s, s.userTeam); break;
    case 'end': s.phase = 'DONE'; msg(s, 'league', 'NFL GM', 'End of the prototype', `You have reached Week 1 of ${s.season}. The prototype covers the 2026 season and the 2027 offseason; you can keep exploring every screen from here.`, undefined, true); requestStop(s, 'deadlines', 'End of the prototype'); break;
  }
  void u;
}
function cutTo53(s: GameState, id: string) {
  const prev = s.phase; s.phase = 'REGULAR' as Phase;   // roster rules switch to the in-season limits
  trimRoster(s, id, LIMITS.active); s.phase = prev; autoDepth(s, id);
}
/** Run the draft without stopping (used when drafting is delegated or the user sims past it). */
export function runDraftAuto(s: GameState) {
  let guard = 400;
  while (s.draft && !s.draft.done && guard-- > 0) { const r = advanceDraft(s, { untilUserPick: false }); if (r.stopped === 'done') break; if (r.stopped === 'user' || r.stopped === 'offer') { for (const o of r.offers) o.status = 'rejected'; const cur = s.draft.order[s.draft.current]; if (cur && cur.owner === s.userTeam) { const { autoDraftUserPick } = draftFns; autoDraftUserPick(s); } } }
  finishDraft(s);
}
import * as draftFns from './draft';
export function finishDraft(s: GameState) {
  if (!s.draft || s.flags[`draftClosed_${s.season}`]) return;
  if (!s.draft.done) return;
  s.flags[`draftClosed_${s.season}`] = true;
  s.draft.grades = draftGrades(s);
  udfaPhase(s);
  const g = s.draft.grades[s.userTeam];
  const mine = s.draft.log.filter(l => l.team === s.userTeam);
  msg(s, 'draft', 'Draft Recap', `Your draft class${g ? ': grade ' + g.grade : ''}`, mine.map(l => `Round ${l.round}, pick ${l.pick}: ${s.players[l.pid]?.pos ?? ''} ${s.players[l.pid]?.name ?? l.pid}`).join('\n') + (g ? `\n\n${g.text}` : '') + `\n\nUndrafted free agents can be signed from the Draft Room for the next few days.`, { screen: 'draft' }, true);
  invalidateValueCache(s);
  for (const id in s.teams) autoDepth(s, id);
}

// ------------------------------------------------------------------------------------------------ the day loop
/** Advance exactly one day. Order: morning business, today's games, calendar events, weekly jobs, then the date moves on. */
export function advanceDay(s: GameState) {
  if (s.phase === 'DONE') return;
  s.shopsToday = 0;
  const season = inRegularSeason(s);
  // --- morning: answers to yesterday's business
  for (const r of respondToProposals(s)) {
    const pr = r.proposal; if (!pr.byUser) continue;
    msg(s, 'trade', `${s.teams[pr.to].gm.name}, ${s.teams[pr.to].nick} GM`, `Trade offer ${r.result}`, r.reaction + (r.counter ? '\n\nThey have sent a counter-offer.' : ''), { screen: 'trade', params: { id: (r.counter ?? pr).id } }, true);
    requestStop(s, 'trades', `The ${s.teams[pr.to].nick} answered your trade offer`, { screen: 'trade', params: { id: (r.counter ?? pr).id } });
  }
  processWaivers(s);
  faDaily(s);
  staffingDaily(s);
  if (tradeWindowOpen(s)) for (const pr of aiTradeDay(s)) {
    if (pr.to !== s.userTeam) continue;
    if (s.settings.auto.trades === 'staff') { pr.status = 'rejected'; continue; }
    msg(s, 'trade', `${s.teams[pr.from].gm.name}, ${s.teams[pr.from].nick} GM`, `Trade offer from the ${s.teams[pr.from].nick}`, pr.note ?? 'We have a proposal for you.', { screen: 'trade', params: { id: pr.id } }, true);
    requestStop(s, 'trades', `Trade offer from the ${s.teams[pr.from].nick}`, { screen: 'trade', params: { id: pr.id } });
  }
  const dc = declareAndTrim(s, s.season + (s.phase === 'REGULAR' || s.phase === 'PLAYOFFS' || s.phase === 'POSTSEASON' || s.phase === 'TAGS' ? 1 : 0));
  if (dc.combine) news(s, 'Combine results are in', 'Workout numbers for this year\'s draft class have been published.', undefined, ['draft']);
  // --- games
  const today = s.games.filter(g => g.date === s.date && !g.played);
  for (const g of today) { s.week = g.week; playGame(s, g); }
  if (today.some(g => g.type !== 'REG')) advancePlayoffs(s);
  // --- calendar
  for (const e of eventOn(s, s.date)) { if (e.phase && !['PLAYOFFS', 'POSTSEASON', 'TAGS', 'FREE_AGENCY', 'PRE_DRAFT', 'DRAFT', 'POST_DRAFT', 'CAMP'].includes(e.phase)) s.phase = e.phase; handleEvent(s, e.key); }
  // UDFA market closes three days after the draft
  if (s.draft?.done && s.flags[`draftClosed_${s.season}`] && !s.flags[`udfaClosed_${s.season}`] && s.date >= addDays(s.calendar.find(c => c.key === 'udfa')!.date, 3)) { udfaPhase(s, { final: true }); s.flags[`udfaClosed_${s.season}`] = true; clearDraftClass(s); }
  // --- weekly jobs (Tuesday)
  if (weekday(s.date) === 2) {
    healInjuries(s);
    for (const id in s.teams) { if (id === s.userTeam && s.settings.auto.rosterMoves === 'you') { autoDepth(s, id); continue; } if (season || s.phase === 'CAMP') aiRosterDay(s, id); else autoDepth(s, id); }
    for (const id in s.teams) if (id !== s.userTeam || s.settings.auto.restructures === 'staff') aiCapFix(s, id, 0.5);
    invalidateValueCache(s);
    for (const id in s.teams) { s.teams[id].needs = teamNeeds(s, id); s.teams[id].strategy = teamStrategy(s, id); }
    weeklyMorale(s); if (season) { weeklyDevelopment(s); weeklyIncidents(s); }
    weeklyFinance(s);
    const y = capYear(s); for (const t of Object.values(s.teams)) { let cash = 0; for (const p of Object.values(s.players)) if (p.team === t.id && p.contract) cash += cashPaid(p.contract, y); t.finance.season.playerCash += cash / 52; }
    for (const id in s.teams) updateGoalProgress(s, id);
    if (season) weeklyNews(s);
    weeklyInbox(s);
    if (new Date(s.date + 'T12:00:00Z').getUTCDate() <= 7) refreshScouting(s);
    // offseason depth signings by AI clubs after the first wave of free agency
    if (s.phase === 'FREE_AGENCY' && s.flags.faOpened && s.date >= addDays(String(s.flags.faOpened), 12)) for (const id in s.teams) if (id !== s.userTeam) aiOffseasonFill(s, id, 68);
    const probs = rosterProblems(s, s.userTeam);
    if (probs.length && season) { msg(s, 'league', 'Director of Football Administration', 'Roster problem', probs.join('\n'), { screen: 'roster' }, true); requestStop(s, 'injuries', probs[0], { screen: 'roster' }); }
  }
  // deadline warnings the day before
  for (const e of eventOn(s, addDays(s.date, 1))) if (e.deadline) { msg(s, 'league', 'League Office', `Tomorrow: ${e.label}`, `${e.label} is tomorrow (${fmtDate(e.date)}).`, { screen: 'home' }); requestStop(s, 'deadlines', `Tomorrow: ${e.label}`); }
  s.date = addDays(s.date, 1);
  void teamCapSummary; void leagueTable; void tx;
}

export interface SimResult { days: number; stopped: string | null }
/** Simulate until a date (inclusive of the work done on the days before it), stopping early when something needs the user. */
export function simulateTo(s: GameState, untilDate: string, maxDays = 400): SimResult {
  let days = 0; s.stop = null;
  while (s.date < untilDate && days < maxDays && s.phase !== 'DONE') {
    if (blocker(s)) break;
    advanceDay(s); days++;
    if (s.stop) break;
  }
  return { days, stopped: (s.stop as { reason: string } | null)?.reason ?? blocker(s) };
}
/** Things that must be dealt with before time can move on. */
export function blocker(s: GameState): string | null {
  if (s.gmProfile.fired) return 'You have been fired. Choose a new job or end your career.';
  if (s.draft && !s.draft.done && s.settings.auto.draft === 'you') return 'The draft is in progress. Finish it in the Draft Room.';
  if (s.draft?.done && !s.flags[`draftClosed_${s.season}`]) finishDraft(s);
  if (inRegularSeason(s) && s.games.some(g => g.date === s.date && !g.played && (g.home === s.userTeam || g.away === s.userTeam))) { const p = rosterProblems(s, s.userTeam); if (p.length) return p[0]; }
  return null;
}
export const nextGame = (s: GameState, teamId = s.userTeam) => s.games.find(g => !g.played && (g.home === teamId || g.away === teamId));
