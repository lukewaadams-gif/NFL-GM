import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import type { GameState, DataPack, Team, Player, Game } from '../src/engine/types';
import { setOvrWeights, calcOvr } from '../src/engine/ratings';
import { teamPlayers } from '../src/engine/value';
import { acceptProposal } from '../src/engine/trade';
import { generateDraftClass, completeRealProspect, declareAndTrim, workoutNumbers } from '../src/engine/prospects';
import { buildDraftOrder, startDraft, advanceDraft, aiSelect, makePick, autoDraftUserPick, aiDraftTradeOffers, udfaPhase, signUdfa, draftGrades, slottedRookieContract, draftHooks } from '../src/engine/draft';

const pack: DataPack = JSON.parse(fs.readFileSync('public/data/pack_core.json', 'utf8'));

/** Minimal GameState straight from the data pack (no other engine modules needed). */
function makeState(userTeam = 'DAL'): GameState {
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

describe('draft class generation', () => {
  it('has a realistic rating and position distribution', () => {
    const counts: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = makeState(); s.rng = seed * 7919; s.date = '2026-12-01';
      const cls = generateDraftClass(s, 2027);
      expect(cls.length).toBe(420); expect(Object.keys(s.prospects).length).toBe(420);
      counts.push(cls.filter(p => p.ovr >= 80).length);
      const byRank = cls.slice().sort((a, b) => a.consensusRank! - b.consensusRank!);
      expect(new Set(cls.map(p => p.consensusRank)).size).toBe(420);
      const r1 = byRank.slice(0, 32), d3 = byRank.slice(105, 257).filter(p => !['K', 'P', 'LS'].includes(p.pos));
      expect(r1.filter(p => p.ovr >= 70 && p.ovr <= 82).length).toBeGreaterThanOrEqual(24);
      expect(r1.filter(p => p.pot >= 80 && p.pot <= 94).length).toBeGreaterThanOrEqual(24);
      expect(d3.filter(p => p.ovr >= 57 && p.ovr <= 69).length / d3.length).toBeGreaterThan(0.8);
      const n = (pos: string) => cls.filter(p => p.pos === pos).length;
      expect(n('QB')).toBeGreaterThanOrEqual(12); expect(n('QB')).toBeLessThanOrEqual(24); expect(n('WR')).toBeGreaterThan(40); expect(n('CB')).toBeGreaterThan(38); expect(n('K') + n('P') + n('LS')).toBeLessThanOrEqual(18);
      for (const p of cls) {
        expect(p.real).toBe(false); expect(p.ovr).toBe(calcOvr(p.attrs, p.pos)); expect(p.pot).toBeGreaterThanOrEqual(p.ovr); expect(p.pot).toBeLessThanOrEqual(99);
        expect(p.age).toBeGreaterThan(20); expect(p.age).toBeLessThan(25); expect(['SEC', 'Big Ten', 'Big 12', 'ACC', 'Other']).toContain(p.conf);
        expect(p.combine?.done).toBe(false); expect(p.collegeStats!.length).toBeGreaterThan(0);
      }
      const conf = (c: string) => cls.filter(p => p.conf === c).length / 420;
      expect(conf('SEC')).toBeGreaterThan(0.17); expect(conf('Big Ten')).toBeGreaterThan(0.15); expect(conf('Other')).toBeLessThan(0.36);
      // media error grows down the board
      const err = (xs: typeof cls) => xs.reduce((a, p) => a + Math.abs(p.mediaGrade - p.ovr), 0) / xs.length;
      expect(err(byRank.slice(250))).toBeGreaterThan(err(byRank.slice(0, 60)));
    }
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    expect(avg).toBeGreaterThanOrEqual(3); expect(avg).toBeLessThanOrEqual(8);
  });
  it('follows the calendar: declarations, combine, pro days', () => {
    const s = makeState(); s.date = '2026-12-01'; generateDraftClass(s, 2027);
    const under = Object.values(s.prospects).filter(p => p.declared === false).length; expect(under).toBeGreaterThan(80);
    expect(declareAndTrim(s).declared.length).toBe(0);
    s.date = '2027-01-15'; const r = declareAndTrim(s);
    expect(r.declared.length + r.returned.length).toBe(under); expect(r.returned.length).toBeGreaterThan(10);
    expect(Object.values(s.prospects).every(p => p.declared)).toBe(true);
    const n = Object.keys(s.prospects).length; expect(new Set(Object.values(s.prospects).map(p => p.consensusRank)).size).toBe(n);
    expect(declareAndTrim(s).returned.length).toBe(0);
    s.date = '2027-02-28'; expect(declareAndTrim(s).combine).toBe(true);
    const tested = Object.values(s.prospects).filter(p => p.combine?.forty != null); expect(tested.length).toBeGreaterThan(150); expect(tested.length).toBeLessThan(n);
    s.date = '2027-03-25'; expect(declareAndTrim(s).proDays).toBe(true);
    const all = Object.values(s.prospects).filter(p => !['K', 'P', 'LS'].includes(p.pos) && p.combine?.forty != null); expect(all.length).toBeGreaterThan(n * 0.85);
    // combine numbers track the athletic ratings
    const fast = all.filter(p => p.attrs.spd >= 90), slow = all.filter(p => p.attrs.spd <= 62);
    const m = (xs: typeof all) => xs.reduce((a, p) => a + p.combine!.forty!, 0) / xs.length;
    expect(m(fast)).toBeLessThan(4.5); expect(m(slow)).toBeGreaterThan(5.0);
    const p = all[0]; expect(workoutNumbers(p)).toEqual(workoutNumbers(p));
  });
  it('completes a real prospect from partial data', () => {
    const s = makeState();
    const mk = (rank: number, name: string) => completeRealProspect(s, { name, pos: 'QB', school: 'Texas', conf: 'SEC', classYear: 'Jr', ht: 76, wt: 225, consensusRank: rank,
      stats: [{ season: 2026, line: { g: 13, att: 420, cmp: 302, pyd: 3900, ptd: 34, int: 6, car: 60, ryd: 310 } }] });
    const a = mk(1, 'Top Passer'), b = mk(150, 'Late Passer');
    expect(a.real).toBe(true); expect(a.ht).toBe(76); expect(a.ovr).toBeGreaterThan(b.ovr); expect(a.ovr).toBeGreaterThanOrEqual(78); expect(b.ovr).toBeLessThan(74);
    expect(a.pot).toBeGreaterThan(a.ovr); expect(a.ovr).toBe(calcOvr(a.attrs, 'QB')); expect(mk(1, 'Top Passer')).toEqual(a);
    const hi = [1, 2, 3, 4, 5, 6, 7, 8].map(i => mk(i * 12, 'P' + i)).map(p => p.ovr);
    expect(hi[0]).toBeGreaterThan(hi[7]);
    const acc = completeRealProspect(s, { name: 'Same Name', pos: 'QB', school: 'X', conf: 'ACC', classYear: 'Sr', consensusRank: 40, stats: [{ season: 2026, line: { g: 12, att: 400, cmp: 296, pyd: 3000 } }] });
    const wild = completeRealProspect(s, { name: 'Same Name', pos: 'QB', school: 'X', conf: 'ACC', classYear: 'Sr', consensusRank: 40, stats: [{ season: 2026, line: { g: 12, att: 400, cmp: 220, pyd: 3000 } }] });
    expect(acc.attrs.sac - acc.attrs.arm).toBeGreaterThan(wild.attrs.sac - wild.attrs.arm);
  });
});

describe('draft order', () => {
  it('orders a hand-built league by record, schedule strength and playoff round', () => {
    const s = makeState();
    const ids = ['ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI'];
    for (const t of Object.keys(s.teams)) if (!ids.includes(t)) delete s.teams[t];
    s.history = []; s.picks = [];
    for (const season of [2027, 2028]) for (let r = 1; r <= 7; r++) for (const t of ids) s.picks.push({ season, round: r, orig: t, owner: t });
    const rec: Record<string, [number, number]> = { ARI: [2, 8], ATL: [4, 6], BAL: [4, 6], BUF: [6, 4], CAR: [7, 3], CHI: [7, 3] };
    for (const t of ids) { s.teams[t].record.w = rec[t][0]; s.teams[t].record.l = rec[t][1]; }
    const g = (home: string, away: string, type: Game['type'], hs: number, as: number): Game => ({ id: `${home}${away}${type}${s.games.length}`, season: 2026, week: 1, date: '2026-10-01', home, away, type, played: true, homeScore: hs, awayScore: as });
    // ATL played the stronger schedule than BAL: BAL picks before ATL
    s.games.push(g('ATL', 'CAR', 'REG', 10, 20), g('ATL', 'CHI', 'REG', 10, 20), g('BAL', 'ARI', 'REG', 20, 10), g('BAL', 'BUF', 'REG', 10, 20));
    // playoffs: BUF lost the wild-card game, CAR lost the Super Bowl to CHI
    s.games.push(g('CAR', 'BUF', 'WC', 24, 10), g('CHI', 'CAR', 'SB', 30, 20));
    s.picks.find(k => k.season === 2027 && k.round === 1 && k.orig === 'ARI')!.owner = 'CHI';       // traded pick keeps its slot
    s.picks.push({ season: 2027, round: 3, orig: 'BUF', owner: 'BUF', comp: true }, { season: 2027, round: 2, orig: 'BUF', owner: 'BUF', comp: true });
    const order = buildDraftOrder(s, 2027);
    expect(order.length).toBe(44);
    expect(order.slice(0, 6).map(k => k.orig)).toEqual(['ARI', 'BAL', 'ATL', 'BUF', 'CAR', 'CHI']);
    expect(order[0].owner).toBe('CHI'); expect(order.map(k => k.pick)).toEqual(order.map((_, i) => i + 1));
    const r3 = order.filter(k => k.round === 3); expect(r3.length).toBe(7); expect(r3[6].comp).toBe(true); expect(r3.slice(0, 6).map(k => k.orig)).toEqual(['ARI', 'BAL', 'ATL', 'BUF', 'CAR', 'CHI']);
    expect(order.every((k, i) => i === 0 || order[i - 1].round <= k.round)).toBe(true);
    expect(s.picks.filter(k => k.season === 2028).every(k => k.pick == null)).toBe(true);
    // without playoff games the history rows decide
    s.games = s.games.filter(x => x.type === 'REG');
    for (const t of ids) s.history.push({ team: t, season: 2026, w: rec[t][0], l: rec[t][1], t: 0, playoff: t === 'ARI' ? 'SB' : null, champion: t === 'ARI' });
    expect(buildDraftOrder(s, 2027)[5].orig).toBe('ARI');
  });
});

describe('full draft', () => {
  function ready(user = 'DAL') {
    const s = makeState(user); s.date = '2026-12-01'; generateDraftClass(s, 2027);
    for (const d of ['2027-01-16', '2027-03-01', '2027-03-26']) { s.date = d; declareAndTrim(s); }
    s.date = '2027-04-22'; s.phase = 'DRAFT'; s.settings.auto = { draft: 'you', udfa: 'you', trades: 'you' } as any;
    return s;
  }
  it('runs seven rounds on the real pack with sensible results', () => {
    const s = ready(); s.settings.auto.draft = 'staff'; s.settings.simStops.trades = false;
    const before: Record<string, number> = {}; for (const t in s.teams) before[t] = teamPlayers(s, t).length;
    const d = startDraft(s); expect(d.order.length).toBe(224); expect(d.season).toBe(2027);
    const res = advanceDraft(s, { untilUserPick: true });
    expect(res.stopped).toBe('done'); expect(s.draft!.done).toBe(true);
    const log = s.draft!.log; expect(log.length).toBe(224);
    expect(new Set(log.map(e => e.pid)).size).toBe(224); expect(log.map(e => e.pick)).toEqual(log.map((_, i) => i + 1));
    const pos: Record<string, number> = {}; let made = 0;
    for (const e of log) {
      const pr = s.prospects[e.pid], pl = s.players[e.pid]; pos[pr.pos] = (pos[pr.pos] || 0) + 1;
      expect(pr.drafted).toEqual({ team: e.team, round: e.round, pick: e.pick });
      expect(pl.team).toBe(e.team); expect(pl.status).toBe('A'); expect(pl.exp).toBe(0); expect(pl.morale).toBe(70); expect(pl.draft).toEqual({ year: 2027, round: e.round, pick: e.pick, team: e.team });
      expect(pl.contract!.rookie).toBe(true); expect(pl.contract!.years.length).toBe(4); expect(pl.contract!.years[0].y).toBe(2027);
      if (['K', 'P', 'LS'].includes(pr.pos)) expect(e.round).toBeGreaterThanOrEqual(5);
      made++;
    }
    expect(made).toBe(224);
    expect(s.picks.filter(k => k.season === 2027 && !k.used).length).toBe(0);
    const total = (t: string) => teamPlayers(s, t).length; let sum = 0; for (const t in s.teams) sum += total(t) - before[t]; expect(sum).toBe(224);
    expect(pos.QB).toBeGreaterThanOrEqual(5); expect(pos.QB).toBeLessThanOrEqual(16);
    expect((pos.K || 0) + (pos.P || 0) + (pos.LS || 0)).toBeLessThanOrEqual(8);
    for (const p of ['WR', 'CB', 'EDGE', 'OT', 'DT', 'LB', 'S', 'RB']) { expect(pos[p]).toBeGreaterThanOrEqual(10); expect(pos[p]).toBeLessThanOrEqual(42); }
    expect((pos.OT || 0) + (pos.OG || 0) + (pos.C || 0)).toBeGreaterThanOrEqual(28);
    // nobody takes two quarterbacks early, round one tracks the consensus board, contracts fall with the slot
    for (const t in s.teams) expect(log.filter(e => e.team === t && e.round <= 3 && s.prospects[e.pid].pos === 'QB').length).toBeLessThanOrEqual(1);
    const r1 = log.filter(e => e.round === 1).map(e => s.prospects[e.pid]);
    expect(r1.filter(p => p.consensusRank! <= 64).length).toBeGreaterThanOrEqual(28);
    expect(r1.filter(p => p.ovr >= 69 && p.ovr <= 82).length).toBeGreaterThanOrEqual(24);
    expect(s.players[log[0].pid].contract!.total).toBeGreaterThan(s.players[log[31].pid].contract!.total); expect(s.players[log[31].pid].contract!.total).toBeGreaterThan(s.players[log[223].pid].contract!.total);
    expect(s.tradeLog.length).toBe(res.trades.length); expect(res.trades.length).toBeLessThanOrEqual(45);
    const g = draftGrades(s); expect(Object.keys(g).length).toBe(32);
    for (const t in g) { expect(g[t].grade).toMatch(/^(A\+|A|A-|B\+|B|B-|C\+|C|C-|D|F)$/); expect(g[t].text.length).toBeGreaterThan(15); }
    expect(new Set(Object.values(g).map(x => x.grade)).size).toBeGreaterThanOrEqual(5);
    // undrafted free agents
    s.settings.auto.udfa = 'you';
    const u1 = udfaPhase(s); expect(s.draft!.udfaOpen).toBe(true); expect(u1.available.length).toBeGreaterThan(0);
    expect(u1.signed.every(x => x.team !== 'DAL')).toBe(true);
    const mine = signUdfa(s, u1.available[0]); expect(mine.ok).toBe(true); expect(mine.player!.team).toBe('DAL'); expect(mine.player!.draft!.round).toBeNull(); expect(signUdfa(s, u1.available[0]).ok).toBe(false);
    udfaPhase(s, { final: true }); expect(s.draft!.udfaOpen).toBe(false);
    for (const t in s.teams) { const n = teamPlayers(s, t).filter(p => ['A', 'PS', 'IR', 'PUP', 'SUSP'].includes(p.status)).length; expect(n).toBeLessThanOrEqual(Math.max(90, before[t] + 12)); if (t !== 'DAL') expect(n).toBeGreaterThanOrEqual(90); }
    JSON.stringify(s);
  });
  it('lets the user pick, auto-pick from his board and trade on the clock', () => {
    const s = ready('NYG'); startDraft(s);
    const myFirst = s.draft!.order.findIndex(k => k.owner === 'NYG');
    expect(makePick(s, Object.keys(s.prospects)[0]).ok).toBe(myFirst === 0);
    let res = advanceDraft(s, { untilUserPick: true });
    while (res.stopped === 'offer') { for (const o of res.offers) o.status = 'rejected'; res = advanceDraft(s, { untilUserPick: true }); }
    expect(res.stopped).toBe('user'); expect(s.draft!.order[s.draft!.current].owner).toBe('NYG');
    expect(advanceDraft(s).stopped).toBe('user');   // waits for the user
    const taken = s.draft!.log[0].pid; expect(makePick(s, taken).ok).toBe(false);
    const avail = Object.values(s.prospects).filter(p => !p.drafted).sort((a, b) => a.consensusRank! - b.consensusRank!);
    s.scouting.board = [taken, avail[3].id, avail[1].id]; s.scouting.dnd = [avail[3].id];
    const e = autoDraftUserPick(s)!; expect(e.pid).toBe(avail[1].id); expect(e.team).toBe('NYG'); expect(s.players[e.pid].team).toBe('NYG');
    // draft-day offers: find one, check the chart, accept it
    let got = null as null | ReturnType<typeof aiDraftTradeOffers>[number];
    for (let i = 0; i < 300 && !s.draft!.done && !got; i++) {
      const r = advanceDraft(s, { untilUserPick: true });
      if (r.offers.length) got = r.offers[0]; else if (r.stopped === 'user') autoDraftUserPick(s);
    }
    expect(got).not.toBeNull();
    const num = (a: any) => s.picks.find(k => k.season === a.season && k.round === a.round && k.orig === a.orig)!;
    const val = (as: any[]) => as.reduce((t, a) => t + (num(a).pick != null && a.season === 2027 ? s.draftValues[String(num(a).pick)] : 100), 0);
    const cur = { owner: s.draft!.order[s.draft!.current].owner };
    const userGives = got!.get, userGets = got!.give;
    if (cur.owner === 'NYG') expect(val(userGets)).toBeGreaterThanOrEqual(val(userGives) * 0.9); else expect(val(userGives)).toBeGreaterThanOrEqual(val(userGets) * 0.9);
    const r = acceptProposal(s, got!.id); expect(r.ok).toBe(true);
    for (const a of userGets) if (a.t === 'pick') expect(num(a).owner).toBe('NYG');
    for (const a of userGives) if (a.t === 'pick') expect(num(a).owner).toBe(got!.from);
    expect(s.draft!.order[s.draft!.current].owner).toBe(cur.owner === 'NYG' ? got!.from : 'NYG');
    s.settings.auto.draft = 'staff'; s.settings.simStops.trades = false;
    expect(advanceDraft(s, { untilUserPick: true }).stopped).toBe('done');
    expect(new Set(s.draft!.log.map(x => x.pid)).size).toBe(224);
  });
  it('survives a save and reload in the middle of the draft', () => {
    let s = ready(); s.settings.auto.draft = 'staff'; s.settings.simStops.trades = false; s.settings.tradeFrequency = 100;
    startDraft(s);
    for (let i = 0; i < 20; i++) advanceDraft(s);
    s = JSON.parse(JSON.stringify(s));
    expect(advanceDraft(s, { untilUserPick: true }).stopped).toBe('done');
    expect(s.draft!.log.length).toBe(224); expect(new Set(s.draft!.log.map(e => e.pid)).size).toBe(224);
    expect(s.picks.filter(k => k.season === 2027 && !k.used).length).toBe(0);
    expect(s.tradeLog.length).toBeGreaterThan(3);
    for (const e of s.draft!.log) { const k = s.picks.find(x => x.used === e.pid)!; expect(k.owner).toBe(e.team); expect(s.players[e.pid].team).toBe(e.team); }
  });
  it('uses the rookie contract hook and never drafts a first-round QB for a club with a young franchise QB', () => {
    const s = ready(); s.settings.simStops.trades = false;
    draftHooks.rookieContract = (st, n, y) => ({ ...slottedRookieContract(st, n, y), source: 'hook' });
    startDraft(s);
    const club = s.draft!.order[0].owner;
    const qb = Object.values(s.prospects).filter(p => p.pos === 'QB').sort((a, b) => b.ovr - a.ovr)[0];
    qb.ovr = 90; qb.pot = 97; qb.consensusRank = 1; qb.mediaGrade = 90; qb.medical = 0; qb.character = 0;
    const own = teamPlayers(s, club).filter(p => p.pos === 'QB')[0]; own.ovr = 90; own.age = 25;
    const e = aiSelect(s)!; draftHooks.rookieContract = undefined;
    expect(e.team).toBe(club); expect(e.pid).not.toBe(qb.id); expect(s.players[e.pid].contract!.source).toBe('hook');
    const c1 = slottedRookieContract(s, 1, 2027), c200 = slottedRookieContract(s, 200, 2027);
    expect(c1.total).toBeGreaterThan(45); expect(c1.total).toBeLessThan(65); expect(c1.fifthYearOption).toBe('available'); expect(c200.total).toBeLessThan(6); expect(c200.years[0].base).toBeGreaterThan(0.8);
  });
});
