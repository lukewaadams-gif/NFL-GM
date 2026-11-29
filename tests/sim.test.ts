import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import type { GameState, Game } from '../src/engine/types';
import { setOvrWeights } from '../src/engine/ratings';
import { autoDepth, starters, teamUnitRatings, DEPTH_SLOTS, buildDepth } from '../src/engine/depth';
import { simulateGame, type SimTeamStats } from '../src/engine/sim/game';

const pack = JSON.parse(fs.readFileSync('public/data/pack_core.json', 'utf8'));

function mkState(seed: number): GameState {
  setOvrWeights(pack.meta);
  const teams: any = {}, players: any = {};
  for (const t of pack.teams) teams[t.id] = { ...t, depth: {}, hc: null, oc: null, dc: null, stc: null, offScheme: 'west_coast', defScheme: t.id < 'M' ? 'cover3' : 'two_high' };
  for (const p of pack.players) if (p.status === 'A' && p.team) players[p.id] = { ...p, inj: undefined, morale: 70, stats: {} };
  const s = { version: 1, seed, rng: seed, date: '2026-09-10', season: 2026, week: 1, phase: 'REGULAR', teams, players, coaches: {}, meta: pack.meta, games: [] } as unknown as GameState;
  for (const id in teams) autoDepth(s, id);
  return s;
}
const mkGame = (i: number, type: Game['type'] = 'REG'): Game => { const s = pack.schedule[i % pack.schedule.length]; return { id: `t${i}`, season: 2026, week: s.week, date: s.date, home: s.home, away: s.away, type, played: false }; };
const sumLines = (box: any, state: GameState, team: string, key: string) => Object.keys(box.players).reduce((x, id) => x + (state.players[id].team === team ? box.players[id][key] || 0 : 0), 0);

describe('depth chart', () => {
  const s = mkState(1);
  it('fills every slot with healthy active players of the team', () => {
    for (const id in s.teams) {
      const d = s.teams[id].depth;
      for (const slot of DEPTH_SLOTS) for (const pid of d[slot]) { expect(s.players[pid].team).toBe(id); expect(s.players[pid].status).toBe('A'); }
      for (const slot of ['QB', 'RB', 'WR', 'TE', 'LT', 'LG', 'C', 'RG', 'RT', 'EDGE', 'DT', 'LB', 'CB', 'S', 'K', 'P', 'KR', 'PR']) expect(d[slot].length, `${id} ${slot}`).toBeGreaterThan(0);
      const line = ['LT', 'LG', 'C', 'RG', 'RT'].map(x => d[x][0]); expect(new Set(line).size).toBe(5);
      expect(d.WR.length).toBeGreaterThanOrEqual(3);
    }
  });
  it('repairs a locked chart instead of rebuilding it and skips injured players', () => {
    const t = s.teams.KC; const qb2 = t.depth.QB[1], qb1 = t.depth.QB[0];
    t.depth.QB = [qb2, qb1]; t.depthLocked = true;
    const lt = t.depth.LT[0]; s.players[lt].inj = { desc: 'torn ACL', seasonEnding: true };
    autoDepth(s, 'KC');
    expect(t.depth.QB[0]).toBe(qb2);
    expect(t.depth.LT[0]).not.toBe(lt); expect(t.depth.LT.length).toBeGreaterThan(0);
    for (const slot of DEPTH_SLOTS) expect(t.depth[slot]).not.toContain(lt);
    const lu = starters(s, 'KC'); expect(lu.OL.length).toBe(5); expect(lu.OL.map(p => p.id)).not.toContain(lt); expect(lu.QB[0].id).toBe(qb2);
    expect(buildDepth(s, 'KC').LT[0]).not.toBe(lt);
    const u = teamUnitRatings(s, 'KC'); for (const k in u) { expect((u as any)[k]).toBeGreaterThan(40); expect((u as any)[k]).toBeLessThanOrEqual(99); }
  });
});

describe('game sim', () => {
  it('is deterministic for a given rng seed and leaves players and teams untouched', () => {
    const a = mkState(4242), b = mkState(4242);
    const before = JSON.stringify([a.players, a.teams]);
    const ga = mkGame(3), gb = mkGame(3);
    simulateGame(a, ga, { keepPbp: true }); simulateGame(b, gb);
    expect(ga.homeScore).toBe(gb.homeScore); expect(ga.awayScore).toBe(gb.awayScore);
    expect(JSON.stringify(ga.box!.players)).toBe(JSON.stringify(gb.box!.players));
    expect(JSON.stringify([a.players, a.teams])).toBe(before);
    expect(a.rng).toBe(b.rng);
    const c = mkState(4243), gc = mkGame(3); simulateGame(c, gc);
    expect(JSON.stringify(gc.box!.players)).not.toBe(JSON.stringify(ga.box!.players));
    expect(ga.box!.pbp!.length).toBeGreaterThan(120); expect(gb.box!.pbp).toBeUndefined();
    expect(ga.box!.pbp!.some(l => /^1st & 10 at [A-Z]{2,3} \d+ — /.test(l))).toBe(true);
    JSON.stringify(ga); // serialisable
  });

  it('produces sane scores and consistent stats over 200 games', () => {
    const s = mkState(99); let pts = 0, ties = 0, homeW = 0, injuries = 0;
    for (let i = 0; i < 200; i++) {
      const g = mkGame(i); const box = simulateGame(s, g);
      const hs = g.homeScore!, as = g.awayScore!;
      expect(g.played).toBe(true);
      for (const sc of [hs, as]) { expect(Number.isInteger(sc)).toBe(true); expect(sc).toBeGreaterThanOrEqual(0); expect(sc).toBeLessThan(80); expect(sc).not.toBe(1); }
      pts += hs + as; if (hs === as) { ties++; expect(g.ot).toBe(true); } if (hs > as) homeW++;
      expect(g.quarters![0].reduce((x, y) => x + y, 0)).toBe(hs); expect(g.quarters![1].reduce((x, y) => x + y, 0)).toBe(as);
      if (!g.ot) expect(g.quarters![0].length).toBe(4);
      // clock: time of possession adds up to the time played and never runs negative
      const top = (box.team[g.home].top + box.team[g.away].top);
      if (!g.ot) expect(Math.abs(top - 3600)).toBeLessThanOrEqual(2); else { expect(top).toBeGreaterThan(3598); expect(top).toBeLessThanOrEqual(4202); }
      for (const line of box.scoring!) {
        const m = /^(Q[1-4]|OT) (\d+):(\d\d) — /.exec(line)!; expect(m, line).toBeTruthy();
        const sec = +m[2] * 60 + +m[3]; expect(sec).toBeGreaterThanOrEqual(0); expect(sec).toBeLessThanOrEqual(900);
      }
      for (const d of box.drives!) { expect(d.q).toBeGreaterThanOrEqual(1); expect(d.q).toBeLessThanOrEqual(5); expect(d.start).toBeGreaterThanOrEqual(1); expect(d.start).toBeLessThanOrEqual(99); expect(d.plays).toBeGreaterThanOrEqual(0); }
      for (const id of [g.home, g.away]) {
        const t = box.team[id] as SimTeamStats; const opp = box.team[id === g.home ? g.away : g.home] as SimTeamStats;
        expect(t.pts).toBe(id === g.home ? hs : as);
        // passing: team net passing yards = receivers' yards - sack yards; QB completions = receptions; QB yards = receiving yards
        const recyd = sumLines(box, s, id, 'recyd'), skyd = sumLines(box, s, id, 'skyd');
        expect(t.passYds).toBe(recyd - skyd); expect(t.sackYds).toBe(skyd);
        expect(sumLines(box, s, id, 'pyd')).toBe(recyd);
        expect(sumLines(box, s, id, 'cmp')).toBe(sumLines(box, s, id, 'rec')); expect(t.passCmp).toBe(sumLines(box, s, id, 'cmp'));
        expect(sumLines(box, s, id, 'att')).toBe(t.passAtt); expect(sumLines(box, s, id, 'tgt')).toBeLessThanOrEqual(t.passAtt);
        expect(sumLines(box, s, id, 'ptd')).toBe(sumLines(box, s, id, 'rectd'));
        expect(sumLines(box, s, id, 'ryd')).toBe(t.rushYds); expect(sumLines(box, s, id, 'car')).toBe(t.rushAtt);
        expect(t.yds).toBe(t.passYds + t.rushYds); expect(t.plays).toBe(t.passAtt + t.rushAtt + t.sacksTaken);
        expect(sumLines(box, s, id, 'sk')).toBe(t.sacksTaken); expect(sumLines(box, s, id, 'sacks')).toBe(t.sacks); expect(t.sacks).toBe(opp.sacksTaken);
        expect(sumLines(box, s, id, 'int')).toBe(t.intThrown); expect(sumLines(box, s, id, 'ints')).toBe(opp.intThrown);
        expect(t.to).toBe(t.intThrown + t.fumLost); expect(sumLines(box, s, id, 'fuml')).toBe(t.fumLost);
        expect(sumLines(box, s, id, 'fgm')).toBe(t.fgm); expect(t.fgm).toBeLessThanOrEqual(t.fga);
        expect(sumLines(box, s, id, 'punts')).toBe(t.punts);
        expect(t.thirdConv).toBeLessThanOrEqual(t.thirdAtt); expect(t.fourthConv).toBeLessThanOrEqual(t.fourthAtt);
        expect(t.plays).toBeGreaterThan(28); expect(t.plays).toBeLessThan(100);
        expect(sumLines(box, s, id, 'gs')).toBe(22);
        // scoring adds up (touchdowns, kicks, two-point tries, safeties)
        const base = t.tds * 6 + t.fgm * 3 + sumLines(box, s, id, 'xpm');
        expect(t.pts).toBeGreaterThanOrEqual(base); expect((t.pts - base) % 2).toBe(0);
      }
      for (const inj of box.injuries!) { expect(inj.weeks).toBeGreaterThanOrEqual(1); expect(inj.desc.length).toBeGreaterThan(3); expect(s.players[inj.pid]).toBeTruthy(); expect(s.players[inj.pid].inj).toBeUndefined(); }
      injuries += box.injuries!.length;
    }
    const ppg = pts / 400;
    expect(ppg).toBeGreaterThan(19.5); expect(ppg).toBeLessThan(26);
    expect(ties).toBeLessThanOrEqual(4); expect(homeW).toBeGreaterThan(80); expect(homeW).toBeLessThan(140);
    expect(injuries / 400).toBeGreaterThan(0.2); expect(injuries / 400).toBeLessThan(0.7);
  });

  it('never ends a playoff game tied', () => {
    const s = mkState(7); let ot = 0;
    for (let i = 0; i < 400; i++) { const g = mkGame(i, i % 2 ? 'WC' : 'SB'); simulateGame(s, g); expect(g.homeScore).not.toBe(g.awayScore); if (g.ot) { ot++; expect(g.quarters![0].length).toBeGreaterThanOrEqual(5); } }
    expect(ot).toBeGreaterThan(3);
  });

  it('copes with a thin, injury-hit roster', () => {
    const s = mkState(11); let n = 0;
    for (const id in s.players) { const p = s.players[id]; if (p.team === 'DAL' && ['QB', 'OT', 'C', 'S', 'K'].includes(p.pos)) { p.inj = { desc: 'test', weeksLeft: 3 }; n++; } }
    expect(n).toBeGreaterThan(5);
    const g: Game = { id: 'x', season: 2026, week: 1, date: '2026-09-10', home: 'DAL', away: 'PHI', type: 'REG', played: false };
    const box = simulateGame(s, g); expect(g.played).toBe(true); expect(box.team.DAL.plays).toBeGreaterThan(30);
  });
});
