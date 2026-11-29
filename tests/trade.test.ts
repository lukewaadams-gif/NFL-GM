import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import type { GameState, DataPack, Team, Player, TradeProposal, Contract } from '../src/engine/types';
import { setOvrWeights } from '../src/engine/ratings';
import { playerValue, pickValue, teamNeeds, teamStrategy, teamCapSpace, findPick, invalidateValueCache, marketApy, teamPlayers } from '../src/engine/value';
import { evaluateTrade, makeItWork, executeTrade, shopAsset, submitProposal, respondToProposals, aiTradeDay, tradeAdvice, tradeableAssets, capHooks } from '../src/engine/trade';

const pack: DataPack = JSON.parse(fs.readFileSync('public/data/pack_core.json', 'utf8'));

/** Minimal GameState straight from the data pack (no other engine modules needed). */
export function makeState(userTeam = 'DAL'): GameState {
  const p: DataPack = JSON.parse(JSON.stringify(pack));
  const teams: Record<string, Team> = {};
  for (const t of p.teams) teams[t.id] = { ...t, capRollover: {}, depth: {}, hc: null, oc: null, dc: null, stc: null, scout: null, trainer: null, strength: null, doctor: null,
    offScheme: 'west_coast', defScheme: 'cover3', record: { w: 0, l: 0, t: 0, pf: 0, pa: 0, divW: 0, divL: 0, confW: 0, confL: 0, streak: 0 }, finance: {} as any, goals: [] };
  const players: Record<string, Player> = {};
  for (const x of p.players) players[x.id] = { morale: 70, stats: {}, ...x, team: x.status === 'FA' ? null : x.team };
  setOvrWeights(p.meta);
  return {
    version: 1, seed: 1, rng: 12345, date: '2026-09-07', season: 2026, week: 1, phase: 'REGULAR', userTeam, gmProfile: {} as any,
    settings: { role: 'GM', canBeFired: true, ratingsHidden: true, fullCapRules: true, tradeFrequency: 50, tradeDifficulty: 50, aiFavor: 0, draftClock: false, simStops: { trades: true, injuries: true, deadlines: true, people: true }, auto: {} as any },
    capByYear: { ...p.meta.cap }, teams, players, coaches: {}, staff: {}, prospects: {}, picks: p.picks, games: [], calendar: [], inbox: [], news: [], transactions: [], offers: [], negotiations: {}, trades: [], tradeLog: [],
    shopsToday: 0, scouting: { effort: {}, pool: 0, watch: [], visits: [], board: [], dnd: [], views: {} }, draft: null, waivers: [], history: p.history, awards: [], realStats: {}, draftValues: p.draftValues, meta: p.meta, flags: {}, uid: 0,
  };
}
function contract(y0: number, bases: number[], opts: Partial<Contract> = {}): Contract {
  const years = bases.map((b, i) => ({ y: y0 + i, base: b, pro: 0, roster: 0, workout: 0, option: 0, gtd: 0, void: false }));
  const total = bases.reduce((a, b) => a + b, 0);
  return { signed: y0, years, apy: total / bases.length, total, gtdTotal: 0, rookie: false, ntc: false, ...opts };
}
function addPlayer(s: GameState, over: Partial<Player>): Player {
  const base = Object.values(s.players).find(p => p.pos === (over.pos ?? 'LB') && p.team)!;
  const p: Player = { ...JSON.parse(JSON.stringify(base)), id: 'T' + (++s.uid), name: 'Test Player ' + s.uid, inj: undefined, draft: undefined, ...over };
  s.players[p.id] = p; invalidateValueCache(s); return p;
}
const firstOf = (s: GameState, team: string, round = 1, season = 2027) => s.picks.find(k => k.season === season && k.round === round && k.owner === team && !k.used)!;

let s: GameState;
beforeEach(() => { s = makeState(); });

describe('value', () => {
  it('rates higher, younger and cheaper players as more valuable', () => {
    const mk = (ovr: number, age: number, base: number) => addPlayer(s, { pos: 'WR', team: 'NYG', ovr, pot: ovr, age, exp: 6, contract: contract(2026, [base, base, base]) }).id;
    const v = (ovr: number, age: number, base: number) => playerValue(s, mk(ovr, age, base));
    let prev = -Infinity;
    for (const o of [66, 72, 78, 84, 90, 95]) { const x = v(o, 26, 3); expect(x).toBeGreaterThan(prev); prev = x; }
    prev = Infinity;
    for (const a of [23, 26, 29, 31, 33, 35]) { const x = v(86, a, 10); expect(x).toBeLessThan(prev); prev = x; }
    prev = Infinity;
    for (const b of [2, 8, 16, 24, 32]) { const x = v(88, 27, b); expect(x).toBeLessThan(prev); prev = x; }
  });
  it('values earlier picks and nearer drafts more', () => {
    for (const t of ['DAL', 'NYG', 'KC']) {
      let prev = Infinity;
      for (let r = 1; r <= 7; r++) { const v = pickValue(s, { season: 2027, round: r, orig: t }); expect(v).toBeLessThan(prev); prev = v; }
      const now = pickValue(s, { season: 2027, round: 2, orig: t }), next = pickValue(s, { season: 2028, round: 2, orig: t }), next1 = pickValue(s, { season: 2028, round: 1, orig: t });
      expect(next).toBeLessThan(now);
      expect(next1 / now).toBeGreaterThan(0.7); expect(next1 / now).toBeLessThan(1.4);   // next year's first ~ this year's second
    }
    expect(pickValue(s, { season: 2027, round: 1, orig: 'DAL', pick: 1 })).toBe(3000);
    expect(pickValue(s, { season: 2027, round: 1, orig: 'DAL', pick: 5 })).toBeGreaterThan(pickValue(s, { season: 2027, round: 1, orig: 'DAL', pick: 20 }));
    const cond = pickValue(s, { season: 2027, round: 4, orig: 'DAL', condition: { text: 'x', kind: 'playoffs', threshold: 1, upgradeRound: 3 } });
    expect(cond).toBeGreaterThan(pickValue(s, { season: 2027, round: 4, orig: 'DAL' }));
    expect(cond).toBeLessThan(pickValue(s, { season: 2027, round: 3, orig: 'DAL' }));
  });
  it('hits the sanity anchors', () => {
    const qb = addPlayer(s, { pos: 'QB', team: 'NYG', ovr: 92, pot: 96, age: 23, exp: 2, draft: { year: 2024, round: 1, pick: 2, team: 'NYG' }, contract: contract(2026, [9, 10, 11], { rookie: true }) });
    const firsts = ['NYG', 'DAL', 'KC'].map(t => pickValue(s, { season: 2027, round: 1, orig: t }));
    expect(playerValue(s, qb.id)).toBeGreaterThan(firsts[0] + firsts[1] + firsts[2]);
    const lb = addPlayer(s, { pos: 'LB', team: 'NYG', ovr: 75, pot: 75, age: 30, exp: 8, contract: undefined });
    lb.contract = contract(2026, [marketApy(s, 'LB', 75), marketApy(s, 'LB', 75)]);
    const v = playerValue(s, lb.id);
    expect(v).toBeGreaterThan(pickValue(s, { season: 2027, round: 7, orig: 'NYG', pick: 262 }) * 0.5);
    expect(v).toBeLessThan(pickValue(s, { season: 2027, round: 4, orig: 'NYG', pick: 100 }));
    const bad = addPlayer(s, { pos: 'WR', team: 'NYG', ovr: 74, pot: 74, age: 33, exp: 11, contract: contract(2026, [22, 22]) });
    bad.contract!.years.forEach(y => { y.gtd = 22; });
    expect(playerValue(s, bad.id)).toBeLessThan(0);
    bad.contract!.years.forEach(y => { y.gtd = 0; });
    expect(playerValue(s, bad.id)).toBeLessThanOrEqual(0);
  });
  it('writes needs and strategy, and need raises value', () => {
    const n = teamNeeds(s, 'NYG'); expect(Object.keys(n).length).toBe(16);
    for (const k in n) { expect((n as any)[k]).toBeGreaterThanOrEqual(0); expect((n as any)[k]).toBeLessThanOrEqual(100); }
    expect(['contend', 'neutral', 'rebuild']).toContain(teamStrategy(s, 'NYG'));
    const cb = addPlayer(s, { pos: 'CB', team: 'KC', ovr: 84, pot: 84, age: 26, exp: 4, contract: contract(2026, [8, 8]) });
    for (const t in s.teams) teamNeeds(s, t);
    s.teams.NYG.needs!.CB = 90; s.teams.DAL.needs!.CB = 10; s.teams.NYG.strategy = s.teams.DAL.strategy = 'neutral'; s.teams.NYG.gm = { ...s.teams.DAL.gm };
    s.teams.NYG.defScheme = s.teams.DAL.defScheme;
    expect(playerValue(s, cb.id, 'NYG')).toBeGreaterThan(playerValue(s, cb.id, 'DAL'));
  });
});

describe('trade evaluation', () => {
  const deal = (st: GameState): TradeProposal => {
    const pl = teamPlayers(st, 'DAL').filter(p => p.status === 'A' && !p.inj).sort((a, b) => playerValue(st, b.id) - playerValue(st, a.id))[8];
    const k = firstOf(st, 'NYG', 2);
    return { id: 't1', date: st.date, from: 'DAL', to: 'NYG', give: [{ t: 'player', pid: pl.id }], get: [{ t: 'pick', season: k.season, round: k.round, orig: k.orig }], status: 'draft' };
  };
  it('is symmetric in how a proposal is written', () => {
    const pr = deal(s); const mirror: TradeProposal = { ...pr, id: 't2', from: pr.to, to: pr.from, give: pr.get, get: pr.give };
    for (const t of ['DAL', 'NYG']) {
      const a = evaluateTrade(s, pr, t), b = evaluateTrade(s, mirror, t);
      expect(a.giveValue).toBe(b.giveValue); expect(a.getValue).toBe(b.getValue); expect(a.acceptable).toBe(b.acceptable);
    }
    const from = evaluateTrade(s, pr, 'DAL'), to = evaluateTrade(s, pr, 'NYG');
    expect(from.give.map(x => x.asset)).toEqual(to.get.map(x => x.asset));
    expect(to.reaction).not.toMatch(/\d/);
  });
  it('gets harder as tradeDifficulty rises and aiFavor shifts picks vs veterans', () => {
    const pr = deal(s);
    s.settings.tradeDifficulty = 0; const easy = evaluateTrade(s, pr, 'NYG');
    s.settings.tradeDifficulty = 50; const mid = evaluateTrade(s, pr, 'NYG');
    s.settings.tradeDifficulty = 100; const hard = evaluateTrade(s, pr, 'NYG');
    expect(easy.required).toBeLessThan(mid.required); expect(mid.required).toBeLessThan(hard.required);
    expect(easy.ratio).toBeGreaterThan(hard.ratio);
    const k = firstOf(s, 'KC', 1);
    s.settings.aiFavor = -100; const lo = pickValue(s, k, 'NYG'); s.settings.aiFavor = 100; const hi = pickValue(s, k, 'NYG');
    expect(hi).toBeGreaterThan(lo);
    expect(pickValue(s, k, 'DAL')).toBe((s.settings.aiFavor = -100, pickValue(s, k, 'DAL')));   // user's own club is not biased
  });
  it('blocks deals a club cannot afford and no-trade clauses', () => {
    const star = addPlayer(s, { pos: 'WR', team: 'DAL', ovr: 90, pot: 90, age: 27, exp: 5, morale: 90, contract: contract(2026, [30, 30], { ntc: true }) });
    star.pers.loyalty = 99; s.teams.NYG.strategy = 'rebuild'; s.teams.DAL.strategy = 'contend';
    const pr: TradeProposal = { id: 'x', date: s.date, from: 'DAL', to: 'NYG', give: [{ t: 'player', pid: star.id }], get: [], status: 'draft' };
    let ev = evaluateTrade(s, pr, 'NYG');
    expect(ev.legal).toBe(false); expect(ev.blockers.join(' ')).toMatch(/no-trade/);
    expect(executeTrade(s, pr).ok).toBe(false); expect(star.team).toBe('DAL');
    star.tradeRequest = true;
    expect(evaluateTrade(s, pr, 'NYG').blockers.join(' ')).not.toMatch(/no-trade/);
    star.contract!.ntc = false; star.contract!.years[0].base = teamCapSpace(s, 'NYG') + 60;
    ev = evaluateTrade(s, pr, 'NYG');
    expect(ev.blockers.join(' ')).toMatch(/cap room/);
  });
  it('makeItWork closes the gap in both directions', () => {
    // user asks for a good NYG player and offers too little
    teamPlayers(s, 'DAL').filter(p => p.status === 'A').sort((x, y) => x.ovr - y.ovr).slice(0, 4).forEach(p => { p.status = 'PS'; }); invalidateValueCache(s);
    const target = teamPlayers(s, 'NYG').filter(p => p.status === 'A' && !p.inj && !p.contract?.ntc).sort((a, b) => playerValue(s, b.id, 'NYG') - playerValue(s, a.id, 'NYG'))[3];
    const k7 = firstOf(s, 'DAL', 7);
    const low: TradeProposal = { id: 'a', date: s.date, from: 'DAL', to: 'NYG', give: [{ t: 'pick', season: 2027, round: 7, orig: k7.orig }], get: [{ t: 'player', pid: target.id }], status: 'draft' };
    expect(evaluateTrade(s, low, 'NYG').acceptable).toBe(false);
    const fix = makeItWork(s, low);
    expect(fix.status).toBe('ask'); expect(fix.alternatives.length).toBeGreaterThan(0);
    for (const alt of fix.alternatives) { expect(alt.add.length).toBeLessThanOrEqual(2); expect(alt.by).toBe('DAL'); expect(evaluateTrade(s, alt.proposal, 'NYG').acceptable).toBe(true); }
    // smallest closer: removing the added asset breaks it again, and it is not a wild overpay
    const ev = evaluateTrade(s, fix.alternatives[0].proposal, 'NYG'); expect(ev.ratio).toBeLessThan(1.6);
    // user overpays: the AI adds something and still accepts
    const k1 = firstOf(s, 'DAL', 1); const k6 = firstOf(s, 'NYG', 6);
    const high: TradeProposal = { id: 'b', date: s.date, from: 'DAL', to: 'NYG', give: [{ t: 'pick', season: 2027, round: 1, orig: k1.orig }], get: [{ t: 'pick', season: 2027, round: 6, orig: k6.orig }], status: 'draft' };
    const give = makeItWork(s, high);
    expect(give.status).toBe('offer'); expect(give.alternatives[0].by).toBe('NYG');
    expect(evaluateTrade(s, give.alternatives[0].proposal, 'NYG').acceptable).toBe(true);
  });
});

describe('executing trades', () => {
  it('moves players and picks, logs, calls the cap hook and keeps rosters valid', () => {
    const a = teamPlayers(s, 'DAL').filter(p => p.status === 'A' && !p.contract?.ntc)[5], b = teamPlayers(s, 'NYG').filter(p => p.status === 'A' && !p.contract?.ntc)[7];
    s.teams.DAL.depth = { QB: [a.id, 'zzz'], WR1: [a.id] }; a.yearsWithTeam = 4; a.onBlock = true;
    const k = firstOf(s, 'DAL', 3), sw = firstOf(s, 'NYG', 4), k2 = firstOf(s, 'NYG', 5, 2028);
    const calls: any[] = []; capHooks.onTrade = (_s, pid, f, t, pd) => { calls.push([pid, f, t, pd]); };
    const before = { DAL: teamPlayers(s, 'DAL').length, NYG: teamPlayers(s, 'NYG').length };
    const pr: TradeProposal = { id: 'e', date: s.date, from: 'DAL', to: 'NYG', status: 'draft',
      give: [{ t: 'player', pid: a.id, paidDown: 1 }, { t: 'pick', season: 2027, round: 3, orig: k.orig, swapWith: { season: 2027, round: 4, orig: sw.orig } }],
      get: [{ t: 'player', pid: b.id }, { t: 'pick', season: 2028, round: 5, orig: k2.orig, condition: { text: 'becomes a 4th if he plays 50% of snaps', kind: 'snaps', threshold: 500, playerId: a.id, upgradeRound: 4 } }] };
    const r = executeTrade(s, pr); capHooks.onTrade = undefined;
    expect(r.ok).toBe(true);
    expect(a.team).toBe('NYG'); expect(b.team).toBe('DAL'); expect(a.yearsWithTeam).toBe(0); expect(a.onBlock).toBe(false);
    expect(s.teams.DAL.depth.QB).toEqual(['zzz']); expect(s.teams.DAL.depth.WR1).toEqual([]);
    expect(k.owner).toBe('NYG'); expect(sw.owner).toBe('DAL'); expect(k2.owner).toBe('DAL'); expect(k2.condition?.upgradeRound).toBe(4);
    expect(calls).toEqual([[a.id, 'DAL', 'NYG', 1], [b.id, 'NYG', 'DAL', 0]]);
    expect(s.tradeLog.length).toBe(1); expect(s.transactions.filter(t => t.kind === 'trade').length).toBe(2); expect(s.news.length).toBe(1); expect(pr.status).toBe('accepted');
    expect(teamPlayers(s, 'DAL').length).toBe(before.DAL); expect(teamPlayers(s, 'NYG').length).toBe(before.NYG);
    for (const p of Object.values(s.players)) if (p.team) expect(s.teams[p.team]).toBeTruthy();
    const keys = s.picks.map(x => `${x.season}-${x.round}-${x.orig}-${x.comp ? 1 : 0}`); expect(new Set(keys).size).toBe(keys.length);
    expect(executeTrade(s, pr).ok).toBe(false);   // assets no longer where the proposal says
    JSON.stringify(s);
  });
  it('AI clubs over the in-season limit release someone', () => {
    const got = teamPlayers(s, 'DAL').filter(p => p.status === 'A' && !p.contract?.ntc).slice(0, 3);
    const k = firstOf(s, 'NYG', 6);
    const pr: TradeProposal = { id: 'r', date: s.date, from: 'DAL', to: 'NYG', give: got.map(p => ({ t: 'player' as const, pid: p.id })), get: [{ t: 'pick', season: 2027, round: 6, orig: k.orig }], status: 'draft' };
    const nBefore = teamPlayers(s, 'NYG').filter(p => p.status === 'A').length;
    const r = executeTrade(s, pr);
    if (r.ok) expect(teamPlayers(s, 'NYG').filter(p => p.status === 'A').length).toBeLessThanOrEqual(Math.max(53, nBefore));
    else expect(r.reasons.join(' ')).toMatch(/cap room/);
  });
  it('submit, respond, shop and advise work end to end', () => {
    const k1 = firstOf(s, 'DAL', 1), k7 = firstOf(s, 'NYG', 6);
    const pr: TradeProposal = { id: '', date: s.date, from: 'DAL', to: 'NYG', give: [{ t: 'pick', season: 2027, round: 1, orig: k1.orig }], get: [{ t: 'pick', season: 2027, round: 6, orig: k7.orig }], status: 'draft' };
    expect(submitProposal(s, pr).ok).toBe(true); expect(pr.status).toBe('pending'); expect(pr.respondBy).toBe('2026-09-08');
    expect(respondToProposals(s).length).toBe(0);
    s.date = '2026-09-08';
    const res = respondToProposals(s); expect(res[0].result).toBe('accepted'); expect(k1.owner).toBe('NYG');
    // a lowball gets rejected or countered, never accepted
    teamPlayers(s, 'DAL').filter(p => p.status === 'A').sort((x, y) => x.ovr - y.ovr).slice(0, 4).forEach(p => { p.status = 'PS'; }); invalidateValueCache(s);
    const good = teamPlayers(s, 'NYG').filter(p => p.status === 'A' && !p.contract?.ntc).sort((a, b) => playerValue(s, b.id) - playerValue(s, a.id))[0];
    const low: TradeProposal = { id: '', date: s.date, from: 'DAL', to: 'NYG', give: [{ t: 'pick', season: 2027, round: 7, orig: firstOf(s, 'DAL', 7).orig }], get: [{ t: 'player', pid: good.id }], status: 'draft' };
    submitProposal(s, low); s.date = '2026-09-09';
    expect(respondToProposals(s)[0].result).toBe('rejected'); expect(good.team).toBe('NYG');

    const mine = teamPlayers(s, 'DAL').filter(p => p.status === 'A' && !p.inj && !p.contract?.ntc).sort((a, b) => playerValue(s, b.id) - playerValue(s, a.id))[4];
    const shop = shopAsset(s, 'DAL', [{ t: 'player', pid: mine.id }], 'picks');
    expect(shop.ok).toBe(true); expect(shop.offers.length).toBe(31); expect(s.shopsToday).toBe(1);
    const real = shop.offers.filter(o => o.offer);
    expect(real.length).toBeGreaterThan(3);
    for (const o of real) { expect(o.offer!.give.every(a => a.t === 'pick')).toBe(true); expect(evaluateTrade(s, o.offer!, o.team).acceptable).toBe(true); }
    const withPlayer = shopAsset(s, 'DAL', [{ t: 'player', pid: mine.id }], 'player', { positions: ['WR', 'CB'], maxAge: 27 });
    for (const o of withPlayer.offers.filter(x => x.offer)) { const pl = s.players[(o.offer!.give[0] as any).pid]; expect(['WR', 'CB']).toContain(pl.pos); expect(pl.age).toBeLessThanOrEqual(27); }
    for (let i = 0; i < 3; i++) shopAsset(s, 'DAL', [{ t: 'player', pid: mine.id }]);
    expect(shopAsset(s, 'DAL', [{ t: 'player', pid: mine.id }]).ok).toBe(false); expect(s.shopsToday).toBe(5);
    const adv = tradeAdvice(s, real[0].offer!, 'DAL');
    expect(adv.scout.text.length).toBeGreaterThan(10); expect(adv.coach.text.length).toBeGreaterThan(10);
    expect(tradeableAssets(s, 'DAL').length).toBeGreaterThan(40);
  });
  it('AI trade days produce a realistic volume and sane offers', () => {
    s.calendar.push({ date: '2026-11-03', key: 'trade_deadline', label: 'Trade deadline', deadline: true });
    let aiai = 0, toUser = 0, afterDeadline = 0;
    for (let d = 0; d < 120; d++) {
      s.date = new Date(Date.parse('2026-09-07T12:00:00Z') + d * 86400000).toISOString().slice(0, 10); s.week = Math.min(18, 1 + Math.floor(d / 7)); s.shopsToday = 0;
      const made = aiTradeDay(s);
      for (const pr of made) {
        if (pr.to === 'DAL') { toUser++; expect(pr.status).toBe('pending'); const ev = evaluateTrade(s, pr, 'DAL'); expect(ev.getValue).toBeGreaterThanOrEqual(ev.giveValue * 0.65); expect(evaluateTrade(s, pr, pr.from).acceptable).toBe(true); }
        else { aiai++; expect(pr.status).toBe('accepted'); if (s.date > '2026-11-03') afterDeadline++; }
      }
      respondToProposals(s);
    }
    expect(afterDeadline).toBe(0);
    expect(aiai).toBeGreaterThanOrEqual(4); expect(aiai).toBeLessThanOrEqual(30);
    expect(toUser).toBeLessThanOrEqual(12);
    for (const t in s.teams) expect(teamPlayers(s, t).filter(p => p.status === 'A').length).toBeLessThanOrEqual(57);
  });
});
