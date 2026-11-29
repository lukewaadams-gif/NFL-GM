import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import type { GameState, Player, OfferTerms, Pos } from '../src/engine/types';
import { setOvrWeights } from '../src/engine/ratings';
import { capHit, contractFromOffer, minimumSalary, teamCapSummary, compensatoryPicks, playerCapHit } from '../src/engine/cap';
import {
  marketValue, playerDemand, evaluateOffer, openNegotiation, submitOffer, aiCompetingOffers, resolveDecision, meetDemand, pendingOfferCap,
  presentValue, weightedOfferValue, compareScores, offerSummary, buildTerms, scaleTerms, teamFactors, validateTerms, signOffer, ageFactor,
  type NegotiationExt,
} from '../src/engine/contracts';
import { addDays } from '../src/engine/util';

const pack = JSON.parse(fs.readFileSync('public/data/pack_core.json', 'utf8'));
setOvrWeights(pack.meta);

function makeState(date = '2026-11-29', phase: GameState['phase'] = 'REGULAR', week = 12): GameState {
  const teams: any = {};
  for (const t of pack.teams) {
    teams[t.id] = {
      ...t, deadMoney: { ...t.deadMoney }, capRollover: {}, depth: {}, hc: null, oc: null, dc: null, stc: null, scout: null, trainer: null, strength: null, doctor: null,
      offScheme: '', defScheme: '', record: { w: 0, l: 0, t: 0, pf: 0, pa: 0, divW: 0, divL: 0, confW: 0, confL: 0, streak: 0 }, goals: [],
    };
  }
  const players: any = {};
  for (const p of pack.players) players[p.id] = { ...p, pers: { ...p.pers }, contract: p.contract ? JSON.parse(JSON.stringify(p.contract)) : undefined, morale: 60, stats: {} };
  return {
    version: 1, seed: 1, rng: 12345, date, season: 2026, week, phase, userTeam: 'LAC',
    settings: { fullCapRules: true } as any, capByYear: { ...pack.meta.cap }, teams, players, coaches: {}, staff: {}, prospects: {}, picks: [], games: [], calendar: [],
    inbox: [], news: [], transactions: [], offers: [], negotiations: {}, trades: [], tradeLog: [], shopsToday: 0, scouting: {} as any, draft: null, waivers: [],
    history: [], awards: [], realStats: {}, draftValues: {}, meta: pack.meta, flags: {}, uid: 0,
  } as unknown as GameState;
}
const fake = (pos: Pos, ovr: number, age = 26, exp = 4): Player => ({
  id: `F-${pos}-${ovr}-${age}`, name: `Fake ${pos}`, first: 'Fake', last: pos, pos, team: null, status: 'FA', bd: null, age, ht: 72, wt: 200, college: null, exp, jersey: 1,
  ovr, pot: ovr, attrs: {}, pers: { leadership: 50, workEthic: 50, loyalty: 50, greed: 50, winner: 50, intelligence: 50, temperament: 50, durability: 50 }, morale: 60, stats: {},
} as Player);

function spearman(a: number[], b: number[]): number {
  const rank = (v: number[]) => { const idx = v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]); const r = new Array(v.length); let i = 0; while (i < idx.length) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1; i = j + 1; } return r; };
  const ra = rank(a), rb = rank(b), n = a.length, ma = (n + 1) / 2;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - ma); da += (ra[i] - ma) ** 2; db += (rb[i] - ma) ** 2; }
  return num / Math.sqrt(da * db);
}

describe('generic helpers', () => {
  it('present value and weighted value', () => {
    expect(presentValue([10, 10], 0.1)).toBeCloseTo(10 + 10 / 1.1, 6);
    const t: OfferTerms = { years: 2, salaries: [10, 10], signingBonus: 5, rosterBonus: [0, 0], gtdYears: 1, voidYears: 0, incentives: 0, ntc: false };
    expect(offerSummary(t)).toEqual({ total: 25, apy: 12.5, guaranteed: 15, years: 2 });
    const allGtd = weightedOfferValue({ ...t, gtdYears: 2 }), part = weightedOfferValue(t), none = weightedOfferValue({ ...t, gtdYears: 0 });
    expect(allGtd).toBeGreaterThan(part); expect(part).toBeGreaterThan(none);
    // early cash is worth more than late cash
    expect(weightedOfferValue({ ...t, salaries: [15, 5], gtdYears: 2 })).toBeGreaterThan(weightedOfferValue({ ...t, salaries: [5, 15], gtdYears: 2 }));
    expect(compareScores(50, 100).verdict).toBe('insulting'); expect(compareScores(75, 100).verdict).toBe('far apart');
    expect(compareScores(90, 100).verdict).toBe('getting closer'); expect(compareScores(96, 100).verdict).toBe('acceptable'); expect(compareScores(110, 100).verdict).toBe('take it now');
  });
  it('buildTerms hits the requested APY and guarantee', () => {
    const t = buildTerms(20, 4, 0.6, 5, 2027);
    const s = offerSummary(t);
    expect(s.apy).toBeCloseTo(20, 2); expect(s.guaranteed / s.total).toBeGreaterThan(0.45); expect(s.guaranteed / s.total).toBeLessThan(0.75);
    expect(validateTerms(t, 5, 2027)).toBeNull();
    expect(validateTerms({ ...t, salaries: [0.5, 1, 1, 1] }, 5, 2027)).toMatch(/minimum/);
    const m = buildTerms(1.0, 1, 0, 5, 2027);
    expect(m.salaries[0]).toBe(minimumSalary(5, 2027)); expect(m.signingBonus).toBe(0);
  });
});

describe('market value', () => {
  const s = makeState();
  it('top of each position lands in the real range', () => {
    const band: [Pos, number, number][] = [['QB', 50, 65], ['EDGE', 35, 45], ['WR', 30, 40], ['OT', 25, 30], ['CB', 25, 32], ['RB', 12, 20], ['K', 4, 7], ['P', 4, 7]];
    const rows: string[] = [];
    for (const [pos, lo, hi] of band) {
      const elite = marketValue(s, fake(pos, pos === 'K' || pos === 'P' ? 92 : 95)).apy, good = marketValue(s, fake(pos, 90)).apy;
      rows.push(`${pos} 95:${elite.toFixed(1)} 90:${good.toFixed(1)} 80:${marketValue(s, fake(pos, 80)).apy.toFixed(1)} 70:${marketValue(s, fake(pos, 70)).apy.toFixed(1)}`);
      expect(elite).toBeGreaterThanOrEqual(lo); expect(elite).toBeLessThanOrEqual(hi);
    }
    console.log('market APY by overall ($M, age 26): ' + rows.join(' | '));
  });
  it('replacement level is near the minimum, value rises with rating, falls with age, grows with the cap', () => {
    for (const pos of pack.meta.positions as Pos[]) {
      expect(marketValue(s, fake(pos, 58)).apy).toBeLessThan(1.6);
      expect(marketValue(s, fake(pos, 45)).apy).toBeGreaterThanOrEqual(minimumSalary(4, 2026));
      let prev = 0;
      for (let o = 50; o <= 99; o++) { const v = marketValue(s, fake(pos, o)).apy; expect(v).toBeGreaterThanOrEqual(prev); prev = v; }
    }
    expect(marketValue(s, fake('RB', 88, 31)).apy).toBeLessThan(marketValue(s, fake('RB', 88, 25)).apy);
    expect(marketValue(s, fake('RB', 88, 31)).years).toBeLessThan(marketValue(s, fake('RB', 88, 25)).years);
    expect(ageFactor('QB', 33)).toBe(1); expect(ageFactor('RB', 30)).toBeLessThan(0.9);
    expect(marketValue(s, fake('WR', 90), 2028).apy / marketValue(s, fake('WR', 90), 2026).apy).toBeCloseTo(344.9 / 301.2, 2);
    const young = { ...fake('WR', 78, 23), pot: 90 };
    expect(marketValue(s, young).apy).toBeGreaterThan(marketValue(s, fake('WR', 78, 23)).apy);
    expect(marketValue(s, fake('QB', 93, 27)).years).toBe(5); expect(marketValue(s, fake('LB', 62)).years).toBe(1);
  });
  it('calibration: predicted vs real APY for contracts signed in 2025-2026', () => {
    const capOf: Record<number, number> = { 2025: 279.2, 2026: 301.2 };
    const rows = (Object.values(s.players) as Player[]).filter(p => p.contract && p.contract.source === 'real' && !p.contract.rookie && p.contract.signed >= 2025 && !(p.draft && p.draft.year === p.contract.signed))
      .map(p => ({ p, real: p.contract!.apy * 301.2 / capOf[p.contract!.signed], pred: marketValue(s, p, 2026).apy }));
    const rho = spearman(rows.map(r => r.real), rows.map(r => r.pred));
    const logErr = rows.map(r => Math.log(r.pred / Math.max(0.9, r.real)));
    const rmse = Math.sqrt(logErr.reduce((a, b) => a + b * b, 0) / rows.length), bias = logErr.reduce((a, b) => a + b, 0) / rows.length;
    const lines: string[] = [];
    for (const pos of pack.meta.positions as Pos[]) {
      const g = rows.filter(r => r.p.pos === pos).sort((a, b) => b.real - a.real);
      if (g.length < 5) continue;
      const top = g.slice(0, 3).map(r => `${r.p.name} ${r.real.toFixed(1)}/${r.pred.toFixed(1)}`).join(', ');
      lines.push(`${pos.padEnd(4)} n=${String(g.length).padStart(3)} rho=${spearman(g.map(r => r.real), g.map(r => r.pred)).toFixed(2)} mean real ${(g.reduce((a, r) => a + r.real, 0) / g.length).toFixed(2)} pred ${(g.reduce((a, r) => a + r.pred, 0) / g.length).toFixed(2)} | top real/pred: ${top}`);
    }
    console.log(`CALIBRATION (APY in $M at the 2026 cap, ${rows.length} veteran contracts signed 2025-26)\n${lines.join('\n')}\nALL  Spearman rho=${rho.toFixed(3)}  log-RMSE=${rmse.toFixed(2)}  log-bias=${bias.toFixed(2)}`);
    expect(rho).toBeGreaterThan(0.8);
    expect(Math.abs(bias)).toBeLessThan(0.15);
  });
});

describe('demands', () => {
  it('personality shapes the opening ask', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    const base = { ...fake('WR', 88, 27, 5), id: 'D1' }; s.players.D1 = base;
    const ask = (over: Partial<Player['pers']>, team = 'LAC', own = false) => {
      const p = s.players.D1; p.pers = { ...fake('WR', 80).pers, ...over }; p.team = own ? team : null; (p as any).lastTeam = undefined;
      return playerDemand(s, 'D1', team, 'fa');
    };
    const neutral = ask({});
    expect(neutral.apy).toBeGreaterThan(neutral.market.apy);
    expect(ask({ greed: 95 }).apy).toBeGreaterThan(neutral.apy); expect(ask({ greed: 10 }).apy).toBeLessThan(neutral.apy);
    // loyalty only helps his own club
    expect(ask({ loyalty: 95 }).apy).toBeCloseTo(neutral.apy, 1);
    const stay = ask({ loyalty: 95 }, 'LAC', true), stay50 = ask({ loyalty: 40 }, 'LAC', true);
    expect(stay.apy).toBeLessThan(stay50.apy);
    // a winner takes less from a contender and wants more from a loser
    s.teams.KC.record.w = 11; s.teams.KC.record.l = 1; s.teams.NYJ.record.w = 1; s.teams.NYJ.record.l = 11;
    const kc = ask({ winner: 70 }, 'KC'), nyj = ask({ winner: 70 }, 'NYJ');
    expect(kc.apy).toBeLessThan(nyj.apy);
    const refuses = ask({ winner: 95 }, 'NYJ');
    expect(refuses.refuses).toMatch(/contender/);
    // older players want guarantees
    const old = { ...fake('WR', 88, 32, 10), id: 'D2' }; s.players.D2 = old;
    const d2 = playerDemand(s, 'D2', 'LAC', 'fa');
    expect(d2.guaranteed / offerSummary(d2.terms).total).toBeGreaterThan(neutral.guaranteed / offerSummary(neutral.terms).total);
  });
  it('refuses extensions that come too early, and holdouts', () => {
    const s = makeState();
    const herbert = Object.values(s.players).find(p => p.name === 'Justin Herbert' && p.pos === 'QB')!;
    expect(playerDemand(s, herbert.id, 'LAC', 'extension').refuses).toMatch(/too early/);
    const rookie = Object.values(s.players).find(p => p.team === 'LAC' && p.contract?.rookie && p.contract.signed === 2025)!;
    expect(playerDemand(s, rookie.id, 'LAC', 'extension').refuses).toMatch(/rookie contract/);
    const expiring = Object.values(s.players).find(p => p.team === 'LAC' && p.contract && p.contract.source === 'real' && !p.contract.rookie && p.contract.years.filter(y => !y.void).slice(-1)[0].y === 2026 && p.exp >= 5)!;
    const d = playerDemand(s, expiring.id, 'LAC', 'resign');
    expect(d.refuses).toBeNull(); expect(d.startYear).toBe(2027);
    expiring.holdout = true;
    expect(playerDemand(s, expiring.id, 'LAC', 'resign').refuses).toMatch(/holding out/);
    expect(openNegotiation(s, expiring.id, 'resign').refusesToTalk).toMatch(/holding out/);
    expect(submitOffer(s, expiring.id, d.terms).ok).toBe(false);
    const r = meetDemand(s, expiring.id);
    expect(r.ok).toBe(true); expect(r.signed).toBe(true);
    expect(expiring.extension).toBeDefined(); expect(expiring.holdout).toBe(false);
    expect(playerCapHit(expiring, 2027)).toBeGreaterThan(0);
  });
});

describe('offer evaluation', () => {
  it('score is monotonic in money and verdicts climb with it', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    for (const [pos, ovr, age] of [['WR', 90, 26], ['QB', 84, 31], ['LB', 72, 29], ['RB', 86, 28], ['K', 85, 30]] as [Pos, number, number][]) {
      const p = { ...fake(pos, ovr, age, 5), id: `E-${pos}` }; s.players[p.id] = p;
      const d = playerDemand(s, p.id, 'LAC', 'fa');
      const order = ['insulting', 'far apart', 'getting closer', 'acceptable', 'take it now'];
      let prev = -1, prevV = 0; const seen = new Set<string>();
      for (let f = 0.3; f <= 1.6; f += 0.05) {
        const ev = evaluateOffer(s, p.id, { team: 'LAC', terms: scaleTerms(d.terms, f, 5, 2027) });
        expect(ev.score).toBeGreaterThanOrEqual(prev); prev = ev.score;
        expect(order.indexOf(ev.verdict)).toBeGreaterThanOrEqual(prevV); prevV = order.indexOf(ev.verdict);
        seen.add(ev.verdict);
      }
      if (ovr >= 80) expect(seen.size).toBe(5);
      const at = evaluateOffer(s, p.id, { team: 'LAC', terms: d.terms });
      expect(at.ratio).toBeCloseTo(1, 2); expect(at.accept).toBe(true);
      // each money lever on its own raises the score
      const base = evaluateOffer(s, p.id, { team: 'LAC', terms: scaleTerms(d.terms, 0.8, 5, 2027) });
      const t = scaleTerms(d.terms, 0.8, 5, 2027);
      expect(evaluateOffer(s, p.id, { team: 'LAC', terms: { ...t, signingBonus: t.signingBonus + 2 } }).score).toBeGreaterThan(base.score);
      expect(evaluateOffer(s, p.id, { team: 'LAC', terms: { ...t, salaries: t.salaries.map(x => x + 1) } }).score).toBeGreaterThan(base.score);
      if (t.gtdYears < t.years) expect(evaluateOffer(s, p.id, { team: 'LAC', terms: { ...t, gtdYears: t.years } }).score).toBeGreaterThan(base.score);
    }
  });
  it('team factors: contender, role and loyalty move the score', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    const p = { ...fake('QB', 80, 28, 6), id: 'TF' }; p.pers.winner = 90; s.players.TF = p;
    s.teams.KC.record.w = 12; s.teams.KC.record.l = 2; s.teams.NYJ.record.w = 2; s.teams.NYJ.record.l = 12;
    const kc = teamFactors(s, p, 'KC'), nyj = teamFactors(s, p, 'NYJ');
    expect(kc.contender).toBeGreaterThan(0); expect(nyj.contender).toBeLessThan(0);
    expect(kc.wouldStart).toBe(false); expect(kc.role).toBeLessThan(0);   // behind Mahomes
    const terms = playerDemand(s, 'TF', 'LAC', 'fa').terms;
    p.pers.winner = 50;
    const a = evaluateOffer(s, 'TF', { team: 'NYJ', terms }), b = evaluateOffer(s, 'TF', { team: 'KC', terms });
    expect(a.moneyScore).toBe(b.moneyScore); expect(a.score).not.toBe(b.score);
    p.team = 'NYJ'; p.pers.loyalty = 95;
    expect(teamFactors(s, p, 'NYJ').loyalty).toBeGreaterThan(0.05);
  });
});

describe('negotiation flow', () => {
  it('free agent: lowball, pending cap, rival bids, decision', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    s.season = 2027;
    for (const t of Object.values(s.teams)) t.capRollover[2027] = 0;
    const p = { ...fake('CB', 86, 27, 5), id: 'FA1' }; (p as any).lastTeam = 'DAL'; s.players.FA1 = p;
    const neg = openNegotiation(s, 'FA1', 'fa') as NegotiationExt;
    expect(neg.refusesToTalk).toBeUndefined(); expect(neg.interest.length).toBeGreaterThan(0);
    const ask = offerSummary(neg.demand);
    expect(ask.apy).toBeGreaterThan(8);
    const mood0 = neg.mood;
    const low = submitOffer(s, 'FA1', scaleTerms(neg.demand, 0.4, 5, 2027));
    expect(low.ok).toBe(true); expect(low.evaluation!.verdict).toBe('insulting'); expect(low.offer!.status).toBe('rejected');
    expect(neg.mood).toBeLessThan(mood0); expect(pendingOfferCap(s, 'LAC')).toBe(0);
    const mid = submitOffer(s, 'FA1', scaleTerms(neg.demand, 0.9, 5, 2027));
    expect(mid.ok).toBe(true); expect(mid.offer!.status).toBe('pending'); expect(mid.offer!.byUser).toBe(true);
    expect(neg.decisionDate! > s.date).toBe(true); expect(neg.decisionDate! <= addDays(s.date, 5)).toBe(true);
    const tied = pendingOfferCap(s, 'LAC');
    expect(tied).toBeCloseTo(capHit(contractFromOffer(mid.offer!.terms, 2027, 5), 2027), 3); expect(tied).toBeGreaterThan(1);
    // a cap-busting offer is refused
    const huge = submitOffer(s, 'FA1', { ...neg.demand, salaries: neg.demand.salaries.map(() => 400) });
    expect(huge.ok).toBe(false); expect(huge.reason).toMatch(/cap space/);
    expect(resolveDecision(s, 'FA1').status).toBe('waiting');
    // run the market day by day
    let result = resolveDecision(s, 'FA1'), rivalOffers = 0, days = 0;
    while (result.status !== 'accepted' && days < 40) {
      s.date = addDays(s.date, 1); days++;
      rivalOffers += aiCompetingOffers(s, 'FA1').length;
      result = resolveDecision(s, 'FA1');
    }
    expect(result.status).toBe('accepted');
    expect(rivalOffers).toBeGreaterThan(0);
    expect(p.contract).toBeDefined(); expect(p.team).toBe(result.offer!.team); expect(p.status).toBe('A');
    expect(s.offers.filter(o => o.pid === 'FA1' && o.status === 'pending').length).toBe(0);
    expect(pendingOfferCap(s, 'LAC')).toBe(0);
    const tx = s.transactions.find(t => t.kind === 'fa-sign') as any;
    expect(tx.payload.pid).toBe('FA1'); expect(tx.payload.from).toBe('DAL'); expect(tx.payload.faType).toBe('UFA');
    console.log(`FA flow: CB 86 asked ${ask.apy.toFixed(1)}M/yr x${ask.years}; signed with ${result.offer!.team} after ${days} days for ${offerSummary(result.offer!.terms).apy.toFixed(1)}M/yr (${rivalOffers} rival bids/raises)`);
    if (p.team !== 'DAL') expect(compensatoryPicks(s, 2028).some(c => c.team === 'DAL' && c.pid === 'FA1')).toBe(true);
    expect(teamCapSummary(s, p.team!, 2027).rows.some(r => r.pid === 'FA1')).toBe(true);
  });
  it('meeting the demand signs him at once when nobody else is ahead; demands drift down in a dry market', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    s.season = 2027;
    const p = { ...fake('S', 74, 28, 5), id: 'FA2' }; s.players.FA2 = p;
    const neg = openNegotiation(s, 'FA2', 'fa') as NegotiationExt;
    const first = offerSummary(neg.demand).apy;
    s.date = addDays(s.date, 6);
    expect(resolveDecision(s, 'FA2').status).toBe('none');
    expect(offerSummary(neg.demand).apy).toBeLessThan(first);
    const r = meetDemand(s, 'FA2');
    expect(r.ok).toBe(true); expect(r.signed).toBe(true);
    expect(p.team).toBe('LAC'); expect(p.contract!.signed).toBe(2027);
    expect((s.negotiations.FA2 as NegotiationExt).closed).toBe('LAC');
    expect(resolveDecision(s, 'FA2').status).toBe('closed');
  });
  it('AI-only market: autoOpen lets rival clubs sign a player the user ignores', () => {
    const s = makeState('2027-03-15', 'FREE_AGENCY', 0);
    s.season = 2027;
    const p = { ...fake('EDGE', 90, 26, 5), id: 'FA3' }; s.players.FA3 = p;
    let days = 0, res = { status: 'none' } as ReturnType<typeof resolveDecision>;
    while (res.status !== 'accepted' && days < 40) { s.date = addDays(s.date, 1); days++; aiCompetingOffers(s, 'FA3', { autoOpen: true }); res = resolveDecision(s, 'FA3'); }
    expect(res.status).toBe('accepted'); expect(p.team).not.toBeNull(); expect(p.team).not.toBe('LAC');
    expect(s.negotiations.FA3).toBeUndefined();
    const apy = p.contract!.apy, mv = marketValue(s, { ...p, team: null } as Player, 2027).apy;
    expect(apy).toBeGreaterThan(mv * 0.8); expect(apy).toBeLessThan(mv * 1.4);
    console.log(`AI market: EDGE 90 signed with ${p.team} in ${days} days at ${apy.toFixed(1)}M/yr (market ${mv.toFixed(1)})`);
    // signOffer can also be used directly
    const q = { ...fake('TE', 70, 27, 5), id: 'FA4' }; s.players.FA4 = q;
    const t = buildTerms(2, 1, 0.3, 5, 2027);
    s.offers.push({ id: 'x1', pid: 'FA4', team: 'LAC', terms: t, date: s.date, kind: 'fa', status: 'pending' });
    signOffer(s, s.offers[s.offers.length - 1]);
    expect(q.team).toBe('LAC'); expect(q.contract!.apy).toBeCloseTo(2, 2);
  });
});
