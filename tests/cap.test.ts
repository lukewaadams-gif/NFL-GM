import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import type { GameState, Player, Contract, OfferTerms, Pos } from '../src/engine/types';
import { setOvrWeights } from '../src/engine/ratings';
import {
  CAP_TABLES, capHit, capHitBreakdown, cashPaid, teamCapSummary, releaseImpact, applyRelease, tradeImpact, applyTradeCap, restructureOptions,
  applyRestructure, computeRollover, isCapCompliant, capProblems, franchiseTagValue, transitionTagValue, rfaTenderValues, applyTag,
  fifthYearOptionValue, exerciseFifthYearOption, rookieContract, udfaContract, minimumSalary, practiceSquadContract, contractFromOffer,
  playerFreeAgentType, expiringContracts, compensatoryPicks, recordFaSign, minimumContract, playerCapHit, applyContractExpiry, capRoomAfter,
  june1DesignationsLeft, leagueCap, erfaTenderValue, TAG_GROUP,
} from '../src/engine/cap';

const pack = JSON.parse(fs.readFileSync('public/data/pack_core.json', 'utf8'));
setOvrWeights(pack.meta);

/** Minimal GameState built from the real data pack. */
function makeState(date = '2026-11-29', phase: GameState['phase'] = 'REGULAR', week = 12): GameState {
  const teams: any = {};
  for (const t of pack.teams) {
    teams[t.id] = {
      ...t, deadMoney: { ...t.deadMoney }, capRollover: {}, depth: {}, hc: null, oc: null, dc: null, stc: null, scout: null, trainer: null, strength: null, doctor: null,
      offScheme: '', defScheme: '', record: { w: 0, l: 0, t: 0, pf: 0, pa: 0, divW: 0, divL: 0, confW: 0, confL: 0, streak: 0 }, goals: [],
    };
  }
  const players: any = {};
  for (const p of pack.players) players[p.id] = { ...p, contract: p.contract ? JSON.parse(JSON.stringify(p.contract)) : undefined, morale: 60, stats: {} };
  return {
    version: 1, seed: 1, rng: 12345, date, season: 2026, week, phase, userTeam: 'BUF',
    settings: { fullCapRules: true } as any, capByYear: { ...pack.meta.cap }, teams, players, coaches: {}, staff: {}, prospects: {}, picks: [], games: [], calendar: [],
    inbox: [], news: [], transactions: [], offers: [], negotiations: {}, trades: [], tradeLog: [], shopsToday: 0, scouting: {} as any, draft: null, waivers: [],
    history: [], awards: [], realStats: {}, draftValues: {}, meta: pack.meta, flags: {}, uid: 0,
  } as unknown as GameState;
}

let uid = 0;
function addPlayer(s: GameState, team: string | null, contract: Contract | undefined, over: Partial<Player> = {}): Player {
  const id = `T${++uid}`;
  const p = {
    id, name: `Test ${id}`, first: 'Test', last: id, pos: 'WR' as Pos, team, status: team ? 'A' : 'FA', bd: null, age: 27, ht: 72, wt: 200, college: null, exp: 5, jersey: 1,
    ovr: 80, pot: 80, attrs: {}, pers: { leadership: 50, workEthic: 50, loyalty: 50, greed: 50, winner: 50, intelligence: 50, temperament: 50, durability: 50 },
    contract, morale: 60, stats: {}, ...over,
  } as Player;
  s.players[id] = p;
  return p;
}
const terms = (o: Partial<OfferTerms>): OfferTerms => ({ years: 1, salaries: [1.3], signingBonus: 0, rosterBonus: [], gtdYears: 0, voidYears: 0, incentives: 0, ntc: false, ...o });
/** 4-year deal signed 2026: bases 10/10/12/14, $20M signing bonus (5 a year). */
const deal = (o: Partial<OfferTerms> = {}, start = 2026) => contractFromOffer(terms({ years: 4, salaries: [10, 10, 12, 14], signingBonus: 20, ...o }), start, 5);

describe('proration and cap hits', () => {
  it('prorates the signing bonus evenly over the contract, max five years', () => {
    const c = deal();
    expect(c.years.map(y => y.pro)).toEqual([5, 5, 5, 5]);
    expect(capHit(c, 2026)).toBe(15);
    expect(capHit(c, 2028)).toBe(17);
    expect(c.total).toBe(66); expect(c.apy).toBe(16.5);
    const six = contractFromOffer(terms({ years: 6, salaries: [5, 5, 5, 5, 5, 5], signingBonus: 30 }), 2026, 5);
    expect(six.years.map(y => y.pro)).toEqual([6, 6, 6, 6, 6, 0]);
  });
  it('void years carry proration only and stretch it', () => {
    const c = contractFromOffer(terms({ years: 3, salaries: [4, 5, 6], signingBonus: 20, voidYears: 2, gtdYears: 1 }), 2026, 5);
    expect(c.years.length).toBe(5);
    expect(c.years.map(y => y.pro)).toEqual([4, 4, 4, 4, 4]);
    expect(c.years.filter(y => y.void).map(y => y.y)).toEqual([2029, 2030]);
    expect(capHit(c, 2026)).toBe(8);
    expect(c.gtdTotal).toBe(24);
    // when the deal expires the remaining void proration accelerates into the first void year
    expect(capHit(c, 2029)).toBe(8); expect(capHit(c, 2030)).toBe(0);
    expect(capHit(c, 2029, { scheduled: true })).toBe(4);
    // void years cannot push proration past five years
    const c2 = contractFromOffer(terms({ years: 4, salaries: [4, 5, 6, 7], signingBonus: 20, voidYears: 4 }), 2026, 5);
    expect(c2.years.length).toBe(5);
  });
  it('cash: signing bonus is paid in the signing year', () => {
    const c = deal();
    expect(cashPaid(c, 2026)).toBe(30); expect(cashPaid(c, 2027)).toBe(10);
  });
  it('every real contract in the pack has a 2026 cap hit of base + proration + roster + workout + option', () => {
    let n = 0;
    for (const p of pack.players) {
      if (!p.contract) continue;
      const y = p.contract.years.find((x: any) => x.y === 2026);
      if (!y) continue;
      n++;
      const want = y.base + y.pro + y.roster + y.workout + y.option;
      expect(Math.abs(capHit(p.contract, 2026) - want)).toBeLessThan(0.0006);
      const b = capHitBreakdown(p.contract, 2026);
      expect(b.base).toBe(y.base); expect(b.proration).toBe(y.pro);
    }
    expect(n).toBeGreaterThan(2000);
  });
});

describe('release', () => {
  let s: GameState; let p: Player;
  beforeEach(() => { s = makeState('2027-03-20', 'FREE_AGENCY', 0); p = addPlayer(s, 'BUF', deal()); s.teams.BUF.deadMoney = {}; });
  it('pre-June 1: all remaining proration accelerates into this year', () => {
    const r = releaseImpact(s, p.id);
    expect(r.capHitBefore).toBe(15);
    expect(r.deadNow).toBe(15); expect(r.deadNext).toBe(0);
    expect(r.savingsNow).toBe(0); expect(r.savingsNext).toBe(17);
    expect(r.postJune1).toBe(false);
  });
  it('post-June 1 designation: this year\'s proration now, the rest next year; two per club per year', () => {
    const r = applyRelease(s, p.id, { postJune1: true });
    expect(r.deadNow).toBe(5); expect(r.deadNext).toBe(10); expect(r.savingsNow).toBe(10); expect(r.usesDesignation).toBe(true);
    expect(s.teams.BUF.deadMoney[2027]).toBe(5); expect(s.teams.BUF.deadMoney[2028]).toBe(10);
    expect(p.contract).toBeUndefined(); expect(p.team).toBe('BUF');
    applyRelease(s, addPlayer(s, 'BUF', deal()).id, { postJune1: true });
    expect(june1DesignationsLeft(s, 'BUF')).toBe(0);
    const third = releaseImpact(s, addPlayer(s, 'BUF', deal()).id, { postJune1: true });
    expect(third.postJune1).toBe(false); expect(third.deadNow).toBe(15);
  });
  it('after June 1 the split is automatic and uses no designation', () => {
    s.date = '2027-06-10'; s.phase = 'POST_DRAFT';
    const r = releaseImpact(s, p.id);
    expect(r.postJune1).toBe(true); expect(r.usesDesignation).toBe(false); expect(r.deadNow).toBe(5); expect(r.deadNext).toBe(10);
  });
  it('guaranteed salary stays as dead money', () => {
    const q = addPlayer(s, 'BUF', deal({ gtdYears: 3 }));
    const pre = releaseImpact(s, q.id);
    expect(pre.deadNow).toBe(15 + 10 + 12); expect(pre.savingsNow).toBe(15 - 37);
    const post = releaseImpact(s, q.id, { postJune1: true });
    expect(post.deadNow).toBe(5 + 10); expect(post.deadNext).toBe(10 + 12);
  });
  it('in season the salary already paid stays on the books', () => {
    const s2 = makeState('2026-11-29', 'REGULAR', 10);
    const q = addPlayer(s2, 'BUF', deal());
    const r = releaseImpact(s2, q.id);
    expect(r.postJune1).toBe(true);
    expect(r.deadNow).toBeCloseTo(5 + 10 * 9 / 18, 3); expect(r.deadNext).toBe(15);
    expect(r.savingsNow).toBeCloseTo(5, 3);
  });
  it('simplified cap: no June 1 rules', () => {
    s.settings.fullCapRules = false;
    const r = releaseImpact(s, p.id, { postJune1: true });
    expect(r.postJune1).toBe(false); expect(r.deadNow).toBe(15); expect(r.deadNext).toBe(0);
    s.date = '2027-07-01';
    expect(releaseImpact(s, p.id).deadNext).toBe(0);
  });
});

describe('trade', () => {
  it('old club keeps the proration, new club takes the salaries', () => {
    const s = makeState('2027-03-20', 'FREE_AGENCY', 0);
    const p = addPlayer(s, 'BUF', deal()); s.teams.BUF.deadMoney = {};
    const t = tradeImpact(s, p.id);
    expect(t.deadNow).toBe(15); expect(t.deadNext).toBe(0); expect(t.savingsNow).toBe(0);
    expect(t.acquiringHitNow).toBe(10); expect(t.acquiringHitNext).toBe(12);
    applyTradeCap(s, p.id);
    expect(s.teams.BUF.deadMoney[2027]).toBe(15);
    expect(p.contract!.years.map(y => y.pro)).toEqual([0, 0, 0]);
    expect(playerCapHit(p, 2027)).toBe(10);
  });
  it('after June 1 the dead money is split, and paying down salary moves it to the old club', () => {
    const s = makeState('2027-08-20', 'CAMP', 0);
    const p = addPlayer(s, 'BUF', deal()); s.teams.BUF.deadMoney = {};
    const t = applyTradeCap(s, p.id, { paidDown: 4 });
    expect(t.postJune1).toBe(true);
    expect(t.deadNow).toBe(5 + 4); expect(t.deadNext).toBe(10);
    expect(t.acquiringHitNow).toBe(6);
    expect(p.contract!.years[0].base).toBe(6);
    expect(s.teams.BUF.deadMoney[2028]).toBe(10);
  });
  it('mid-season the old club has paid part of the base', () => {
    const s = makeState('2026-11-03', 'REGULAR', 10);
    const p = addPlayer(s, 'BUF', deal());
    const t = tradeImpact(s, p.id);
    expect(t.deadNow).toBeCloseTo(5 + 5, 3); expect(t.deadNext).toBe(15); expect(t.acquiringHitNow).toBeCloseTo(5, 3);
  });
});

describe('restructure', () => {
  it('converts base into a bonus spread over remaining years plus void years (max 5)', () => {
    const s = makeState('2028-03-20', 'FREE_AGENCY', 0);
    const p = addPlayer(s, 'BUF', deal());           // 2028: base 12, 2029: base 14, 5 proration each
    const o = restructureOptions(s, p.id);
    expect(o.ok).toBe(true);
    const min = minimumSalary(5, 2028);
    expect(o.maxConvert).toBeCloseTo(12 - min, 3);
    expect(o.options.map(x => x.prorationYears)).toEqual([2, 3, 4, 5]);
    expect(o.options[0].capSavedNow).toBeCloseTo(o.maxConvert / 2, 2);
    const before = playerCapHit(p, 2028);
    const r = applyRestructure(s, p.id, 10, 2);
    expect(r.ok).toBe(true); expect(r.prorationYears).toBe(4); expect(r.capSavedNow).toBe(7.5);
    expect(playerCapHit(p, 2028)).toBe(before - 7.5);
    expect(p.contract!.years.find(y => y.y === 2028)!.base).toBe(2);
    expect(p.contract!.years.find(y => y.y === 2029)!.pro).toBe(7.5);
    const voids = p.contract!.years.filter(y => y.void);
    expect(voids.map(y => y.y)).toEqual([2030, 2031]); expect(voids.every(y => y.pro === 2.5 && y.base === 0)).toBe(true);
    expect(p.contract!.restructured).toEqual([2028]);
    // total cap charged is unchanged, only its timing
    expect(p.contract!.years.reduce((a, y) => a + y.pro + (y.void ? 0 : y.base), 0)).toBeCloseTo(66, 3);
    // cutting him later now leaves the pushed money behind
    s.date = '2029-03-20';
    expect(releaseImpact(s, p.id).deadNow).toBe(7.5 + 2.5 + 2.5);
  });
  it('cannot go below the minimum salary, and rookie deals are locked', () => {
    const s = makeState('2027-03-20', 'FREE_AGENCY', 0);
    const p = addPlayer(s, 'BUF', deal());
    const r = applyRestructure(s, p.id, 999, 0);
    expect(p.contract!.years.find(y => y.y === 2027)!.base).toBeCloseTo(minimumSalary(5, 2027), 3);
    expect(r.converted).toBeCloseTo(10 - minimumSalary(5, 2027), 3);
    const rk = addPlayer(s, 'BUF', rookieContract(s, 5, 2026), { exp: 1, draft: { year: 2026, round: 1, pick: 5, team: 'BUF' } });
    expect(restructureOptions(s, rk.id).ok).toBe(false);
  });
});

describe('team cap summary', () => {
  it('in season every contract counts, including IR and the practice squad', () => {
    const s = makeState();
    const c = teamCapSummary(s, 'BUF');
    const mine = pack.players.filter((p: any) => p.team === 'BUF' && p.contract);
    const sum = mine.reduce((a: number, p: any) => a + capHit(p.contract, 2026), 0);
    expect(c.top51).toBe(false);
    expect(c.commitments).toBeCloseTo(sum + s.teams.BUF.deadMoney[2026], 1);
    expect(c.practiceSquad).toBeGreaterThan(2); expect(c.injuredReserve).toBeGreaterThan(0);
    expect(c.limit).toBe(301.2); expect(c.space).toBeCloseTo(c.limit - c.commitments, 2);
    expect(c.cash).toBeGreaterThan(100);
  });
  it('top 51 in the offseason: 51 largest hits plus the proration of the rest plus dead money', () => {
    const s = makeState('2026-08-20', 'CAMP', 0);
    s.teams.KC.deadMoney = { 2026: 7 };
    const c = teamCapSummary(s, 'KC');
    expect(c.top51).toBe(true);
    const rows = c.rows.filter(r => r.status !== 'PS');
    expect(rows.length).toBeGreaterThan(51);
    const top = rows.slice(0, 51).reduce((a, r) => a + r.hit, 0), rest = rows.slice(51).reduce((a, r) => a + r.proration, 0);
    expect(c.activeCommit).toBeCloseTo(top, 2); expect(c.outside51Proration).toBeCloseTo(rest, 2);
    expect(c.commitments).toBeCloseTo(top + rest + 7 + c.voidCharges + c.practiceSquad, 2);
    expect(rows[50].hit).toBe(c.cutoff51);
    const all = teamCapSummary(s, 'KC', 2026, { top51: false });
    expect(all.commitments).toBeGreaterThan(c.commitments);
    // a new minimum deal below the 51st hit costs nothing; a bigger one costs the difference
    expect(capRoomAfter(s, 'KC', c.cutoff51 - 0.01, 2026)).toBe(c.space);
    expect(capRoomAfter(s, 'KC', c.cutoff51 + 5, 2026)).toBeCloseTo(c.space - 5, 3);
    // simplified cap: no top 51
    s.settings.fullCapRules = false;
    expect(teamCapSummary(s, 'KC').top51).toBe(false);
    expect(teamCapSummary(s, 'KC').commitments).toBeCloseTo(all.commitments, 1);
  });
  it('rollover carries unused space into next year', () => {
    const s = makeState();
    const before = teamCapSummary(s, 'NYJ', 2026);
    expect(before.space).toBeGreaterThan(0);
    const amt = computeRollover(s, 'NYJ', 2026);
    expect(amt).toBeCloseTo(before.space, 3);
    expect(s.teams.NYJ.capRollover[2027]).toBe(amt);
    const next = teamCapSummary(s, 'NYJ', 2027);
    expect(next.rollover).toBe(amt); expect(next.limit).toBeCloseTo(leagueCap(s, 2027) + amt, 3);
    // a club over the cap rolls nothing
    const p = addPlayer(s, 'NYJ', deal({ salaries: [400, 1.3, 1.3, 1.3] }));
    expect(isCapCompliant(s, 'NYJ')).toBe(false);
    expect(computeRollover(s, 'NYJ', 2026)).toBe(0);
    expect(capProblems(s, 'NYJ')[0]).toMatch(/Over the 2026 salary cap by \$/);
    delete s.players[p.id];
    expect(isCapCompliant(s, 'NYJ')).toBe(true);
  });
  it('prints league cap sheet sanity', () => {
    const s = makeState();
    const rows = Object.keys(s.teams).map(t => teamCapSummary(s, t));
    const over = rows.filter(r => r.space < 0);
    console.log(`2026 in-season cap space: min ${Math.min(...rows.map(r => r.space)).toFixed(1)}, median ${rows.map(r => r.space).sort((a, b) => a - b)[16].toFixed(1)}, max ${Math.max(...rows.map(r => r.space)).toFixed(1)}; clubs over: ${over.map(r => r.team).join(',') || 'none'}`);
    expect(rows.length).toBe(32);
  });
});

describe('tags, tenders and options', () => {
  const s = makeState();
  it('tag values are ordered by position and grow with the cap', () => {
    const f = (pos: Pos) => franchiseTagValue(s, pos, 2026), t = (pos: Pos) => transitionTagValue(s, pos, 2026);
    expect(f('QB')).toBe(43.895); expect(f('WR')).toBe(27.298); expect(f('RB')).toBe(14.293);
    for (const pos of pack.meta.positions as Pos[]) { expect(f(pos)).toBeGreaterThan(t(pos)); if (pos !== 'QB') expect(f('QB')).toBeGreaterThan(f(pos)); }
    expect(f('QB')).toBeGreaterThan(f('WR')); expect(f('WR')).toBeGreaterThan(f('CB')); expect(f('CB')).toBeGreaterThan(f('S'));
    expect(f('S')).toBeGreaterThan(f('TE')); expect(f('TE')).toBeGreaterThan(f('RB')); expect(f('RB')).toBeGreaterThan(f('K'));
    expect(f('OT')).toBe(f('OG')); expect(f('K')).toBe(f('P'));
    expect(franchiseTagValue(s, 'QB', 2027)).toBeCloseTo(43.895 * 322.3 / 301.2, 2);
  });
  it('a tag is at least 120% of the prior salary; one tag per club per year', () => {
    const s2 = makeState('2027-02-20', 'TAGS', 0);
    const c = contractFromOffer(terms({ years: 1, salaries: [30] }), 2026, 6);
    const p = addPlayer(s2, 'BUF', c, { pos: 'WR', exp: 6 });
    expect(franchiseTagValue(s2, 'WR', 2027, p.id)).toBe(36);
    const r = applyTag(s2, p.id, 'franchise');
    expect(r.ok).toBe(true); expect(r.year).toBe(2027);
    expect(p.extension!.tag).toBe('franchise'); expect(playerCapHit(p, 2027)).toBe(36); expect(p.extension!.gtdTotal).toBe(36);
    expect(s2.teams.BUF.tagsUsed![2027]).toBe(p.id);
    const q = addPlayer(s2, 'BUF', contractFromOffer(terms({ years: 1, salaries: [3] }), 2026, 6), { pos: 'CB', exp: 6 });
    expect(applyTag(s2, q.id, 'transition').ok).toBe(false);
    applyContractExpiry(s2, p.id, 2027);
    expect(p.contract!.tag).toBe('franchise'); expect(p.extension).toBeUndefined();
  });
  it('RFA and ERFA tenders', () => {
    const s2 = makeState('2027-02-20', 'TAGS', 0);
    const v = rfaTenderValues(s2, 2026);
    expect(v.first).toBeGreaterThan(v.second); expect(v.second).toBeGreaterThan(v.original); expect(v.original).toBeGreaterThan(v.rofr);
    const rfa = addPlayer(s2, 'BUF', udfaContract(s2, 2024), { exp: 2 });
    expect(playerFreeAgentType(s2, rfa.id)).toBe('RFA');
    const r = applyTag(s2, rfa.id, 'rfa-second');
    expect(r.ok).toBe(true); expect(r.value).toBeCloseTo(5.767 * 322.3 / 301.2, 2); expect(rfa.extension!.tag).toBe('rfa');
    expect(applyTag(s2, addPlayer(s2, 'BUF', udfaContract(s2, 2024), { exp: 2 }).id, 'erfa').ok).toBe(false);
    const erfa = addPlayer(s2, 'BUF', minimumContract(1, 2026), { exp: 1 });
    expect(playerFreeAgentType(s2, erfa.id)).toBe('ERFA');
    expect(applyTag(s2, erfa.id, 'erfa').value).toBe(minimumSalary(2, 2027));
    expect(erfaTenderValue(s2, erfa.id, 2027)).toBe(minimumSalary(2, 2027));
    const ufa = addPlayer(s2, 'BUF', rookieContract(s2, 40, 2023), { exp: 3 });
    expect(playerFreeAgentType(s2, ufa.id)).toBe('UFA');
    const exp = expiringContracts(s2, 'BUF', 2026);
    expect(exp.find(e => e.pid === ufa.id)!.faType).toBe('UFA');
    expect(exp.find(e => e.pid === rfa.id)).toBeUndefined();   // tendered, so no longer expiring
  });
  it('fifth-year option by tier', () => {
    const s2 = makeState('2027-04-20', 'PRE_DRAFT', 0);
    const mk = (pos: Pos) => addPlayer(s2, 'BUF', rookieContract(s2, 10, 2024), { pos, exp: 3, draft: { year: 2024, round: 1, pick: 10, team: 'BUF' } });
    const a = mk('WR');
    const basic = fifthYearOptionValue(s2, a.id);
    expect(basic.eligible).toBe(true); expect(basic.tier).toBe('basic'); expect(basic.year).toBe(2028);
    a.stats = { 2024: { snaps: 900 }, 2025: { snaps: 950 }, 2026: { snaps: 400 } };
    const pt = fifthYearOptionValue(s2, a.id);
    expect(pt.tier).toBe('playtime'); expect(pt.value).toBeGreaterThan(basic.value);
    s2.awards.push({ season: 2025, name: 'Pro Bowl', pid: a.id });
    const pb1 = fifthYearOptionValue(s2, a.id);
    expect(pb1.tier).toBe('probowl1'); expect(pb1.value).toBe(transitionTagValue(s2, 'WR', 2027));
    s2.awards.push({ season: 2026, name: 'Pro Bowl', pid: a.id });
    const pb2 = fifthYearOptionValue(s2, a.id);
    expect(pb2.tier).toBe('probowl2'); expect(pb2.value).toBe(franchiseTagValue(s2, 'WR', 2027));
    expect(pb2.value).toBeGreaterThan(pb1.value); expect(pb1.value).toBeGreaterThan(pt.value);
    exerciseFifthYearOption(s2, a.id);
    expect(a.contract!.fifthYearOption).toBe('exercised');
    const y5 = a.contract!.years.find(y => y.y === 2028)!;
    expect(y5.base).toBe(pb2.value); expect(y5.gtd).toBe(pb2.value);
    expect(fifthYearOptionValue(s2, a.id).eligible).toBe(false);
    // second-rounders have no option; deadline passes in May
    const b = addPlayer(s2, 'BUF', rookieContract(s2, 40, 2024), { exp: 3, draft: { year: 2024, round: 2, pick: 40, team: 'BUF' } });
    expect(fifthYearOptionValue(s2, b.id).eligible).toBe(false);
    const c = mk('QB'); s2.date = '2027-05-20';
    expect(fifthYearOptionValue(s2, c.id).eligible).toBe(false);
    for (const g of Object.keys(CAP_TABLES.transition) as (keyof typeof CAP_TABLES.transition)[]) {
      expect(CAP_TABLES.fifthYear.basic[g]).toBeLessThan(CAP_TABLES.fifthYear.playtime[g]);
      expect(CAP_TABLES.fifthYear.playtime[g]).toBeLessThan(CAP_TABLES.transition[g]);
    }
    expect(TAG_GROUP.EDGE).toBe('DE');
  });
});

describe('rookie scale and minimums', () => {
  const s = makeState();
  it('rookie scale is monotonic by pick', () => {
    let prevT = Infinity, prevB = Infinity, prevH = Infinity;
    for (let pick = 1; pick <= 257; pick++) {
      const c = rookieContract(s, pick, 2026);
      const sb = c.years.reduce((a, y) => a + y.pro, 0);
      expect(c.years.length).toBe(4); expect(c.rookie).toBe(true);
      expect(c.total).toBeLessThanOrEqual(prevT + 1e-9); expect(sb).toBeLessThanOrEqual(prevB + 0.002); expect(capHit(c, 2026)).toBeLessThanOrEqual(prevH + 0.001);
      prevT = c.total; prevB = sb; prevH = capHit(c, 2026);
      for (let i = 0; i < 4; i++) expect(c.years[i].base).toBeGreaterThanOrEqual(minimumSalary(i, 2026 + i) - 1e-9);
      if (pick <= 32) { expect(c.gtdTotal).toBeCloseTo(c.total, 2); expect(c.fifthYearOption).toBe('available'); }
      else expect(c.fifthYearOption).toBeUndefined();
    }
    const one = rookieContract(s, 1, 2026);
    expect(one.total).toBeCloseTo(57.27, 1);
    expect(capHit(one, 2027) / capHit(one, 2026)).toBeCloseTo(1.25, 2);
    expect(rookieContract(s, 257, 2026).gtdTotal).toBeLessThan(0.2);
    expect(rookieContract(s, 1, 2027).total).toBeGreaterThan(one.total);
    console.log('rookie scale 2026: ' + [1, 5, 10, 16, 32, 33, 64, 100, 101, 176, 257].map(k => { const c = rookieContract(s, k, 2026); return `#${k} ${c.total.toFixed(2)} (SB ${(c.years[0].pro * 4).toFixed(2)})`; }).join(', '));
  });
  it('minimum salaries, UDFA and practice squad deals', () => {
    expect(minimumSalary(0, 2026)).toBe(0.885); expect(minimumSalary(3, 2026)).toBe(1.145); expect(minimumSalary(5, 2026)).toBe(1.215);
    expect(minimumSalary(12, 2026)).toBe(1.3); expect(minimumSalary(7, 2027)).toBe(1.345); expect(minimumSalary(2, 2027)).toBe(1.12);
    for (let e = 1; e < 10; e++) expect(minimumSalary(e, 2026)).toBeGreaterThanOrEqual(minimumSalary(e - 1, 2026));
    const u = udfaContract(s, 2026);
    expect(u.years.length).toBe(3); expect(u.years[0].base).toBe(0.885); expect(u.gtdTotal).toBeCloseTo(0.015, 3);
    const ps = practiceSquadContract(s, 1, 2026);
    expect(ps.total).toBe(0.2475); expect(ps.source).toBe('ps');
    expect(practiceSquadContract(s, 6, 2026).total).toBeGreaterThan(ps.total);
    expect(practiceSquadContract(s, 1, 2026, 9).total).toBeCloseTo(0.2475 / 2, 3);
  });
  it('veteran salary benefit: 4+ year veteran on a one-year minimum deal is charged the 2-year minimum', () => {
    const c = minimumContract(9, 2026) as any;
    expect(c.vsb).toBe(true); expect(c.years[0].base).toBe(1.3);
    expect(capHit(c, 2026)).toBe(1.075); expect(cashPaid(c, 2026)).toBe(1.3);
    expect(capHitBreakdown(c, 2026).vsbCredit).toBeCloseTo(0.225, 3);
    const withBonus = contractFromOffer(terms({ salaries: [1.215], signingBonus: 0.1675 }), 2026, 5) as any;
    expect(withBonus.vsb).toBe(true); expect(capHit(withBonus, 2026)).toBeCloseTo(1.075 + 0.1675, 2);
    expect((contractFromOffer(terms({ salaries: [1.215], signingBonus: 0.5 }), 2026, 5) as any).vsb).toBeUndefined();
    expect((minimumContract(3, 2026) as any).vsb).toBeUndefined();
    expect((contractFromOffer(terms({ years: 2, salaries: [1.3, 1.345] }), 2026, 9) as any).vsb).toBeUndefined();
    expect(capHit(c, 2026, { simple: true })).toBe(1.3);
  });
});

describe('compensatory picks', () => {
  it('nets players lost against players signed, max four per club', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    const sign = (from: string | null, to: string, apy: number, faType: any = 'UFA', date = '2027-03-15') => {
      const p = addPlayer(s, to, undefined);
      s.date = date;
      recordFaSign(s, { pid: p.id, pos: 'WR', from, to, apy, years: 3, total: apy * 3, faType, leagueYear: 2027 });
      return p.id;
    };
    const big = sign('BUF', 'MIA', 25);        // BUF loses a 3rd-round value player
    sign('BUF', 'NYJ', 10);                     // 5th-round value
    sign('BUF', 'NE', 6);                       // 6th
    sign('DAL', 'BUF', 10.5);                      // BUF signs one: cancels the 10 (best lost player worth no more than 10.5)
    sign('KC', 'DEN', 30, 'SFA');               // released player: does not count
    sign('KC', 'LV', 12, 'UFA', '2027-06-01');  // after the cut-off: does not count
    sign('PHI', 'PHI', 20);                     // re-signed: does not count
    sign(null, 'SEA', 20);                      // no former club
    for (let i = 0; i < 6; i++) sign('SF', 'ARI', 15 + i);
    const picks = compensatoryPicks(s, 2028);
    const buf = picks.filter(p => p.team === 'BUF');
    expect(buf.map(p => p.round)).toEqual([3, 6]); expect(buf[0].pid).toBe(big);
    expect(picks.filter(p => p.team === 'SF').length).toBe(4);
    expect(picks.filter(p => p.team === 'KC' || p.team === 'PHI').length).toBe(0);
    expect(picks.find(p => p.team === 'DAL')!.round).toBe(5);
    expect(picks.length).toBeLessThanOrEqual(32);
    expect(picks.every(p => p.pick.comp && p.pick.season === 2028 && p.round >= 3 && p.round <= 7)).toBe(true);
    for (let i = 1; i < picks.length; i++) expect(picks[i].round).toBeGreaterThanOrEqual(picks[i - 1].round);
    expect(compensatoryPicks(s, 2027).length).toBe(0);
  });
});
