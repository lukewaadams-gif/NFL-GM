// Calibration harness for the game sim: plays thousands of games between the real rosters and prints league averages.
// Usage: npx tsx scripts/calibrate-sim.ts [games=2176] [seed=12345]
import fs from 'node:fs';
import type { GameState, Game, Player } from '../src/engine/types';
import { setOvrWeights } from '../src/engine/ratings';
import { autoDepth, teamUnitRatings } from '../src/engine/depth';
import { simulateGame, type SimTeamStats } from '../src/engine/sim/game';

export function buildCalibState(seed = 12345): GameState {
  const pack = JSON.parse(fs.readFileSync('public/data/pack_core.json', 'utf8'));
  setOvrWeights(pack.meta);
  const teams: any = {}; const players: any = {};
  for (const t of pack.teams) teams[t.id] = { ...t, depth: {}, hc: t.hc ?? null, oc: t.oc ?? null, dc: t.dc ?? null, stc: null, offScheme: t.offScheme || 'west_coast', defScheme: t.defScheme || 'cover3' };
  const byTeam: Record<string, any[]> = {};
  for (const p of pack.players) if (p.status === 'A' && p.team && teams[p.team]) (byTeam[p.team] ||= []).push(p);
  for (const id in byTeam) for (const p of byTeam[id].sort((a, b) => b.ovr - a.ovr).slice(0, 53)) players[p.id] = { ...p, inj: undefined, morale: 70, stats: {} };
  // keep specialists even if they fell outside the top 53
  for (const id in byTeam) for (const pos of ['K', 'P', 'LS', 'QB']) if (!Object.values(players).some((p: any) => p.team === id && p.pos === pos)) { const x = byTeam[id].find(p => p.pos === pos); if (x) players[x.id] = { ...x, morale: 70, stats: {} }; }
  const coaches: any = {}; for (const c of pack.coaches || []) coaches[c.id] = c;
  const state = { version: 1, seed, rng: seed, date: pack.meta.startDate, season: pack.meta.season, week: 1, phase: 'REGULAR', teams, players, coaches, meta: pack.meta, games: [] } as unknown as GameState;
  for (const id in teams) autoDepth(state, id);
  (state as any)._schedule = pack.schedule;
  return state;
}

function main() {
  const N = Number(process.argv[2] || 2176), seed = Number(process.argv[3] || 12345);
  const state = buildCalibState(seed);
  const sched: any[] = (state as any)._schedule;
  const top30: Record<string, number> = {};
  for (const id in state.teams) { const l = Object.values(state.players).filter(p => p.team === id).map(p => p.ovr).sort((a, b) => b - a).slice(0, 30); top30[id] = l.reduce((a, b) => a + b, 0) / l.length; }
  const T: Record<string, number> = {}; const add = (k: string, v: number) => { T[k] = (T[k] || 0) + v; };
  const ptot: Record<string, Record<string, number>> = {};
  const tg: Record<string, number> = {}; const tw: Record<string, number> = {}; const tpf: Record<string, number> = {};
  const weeks: number[] = []; const scores: Record<number, number> = {};
  let homeW = 0, ties = 0, ot = 0, fav = 0, favN = 0, fav2 = 0, fav2N = 0, drives = 0, maxPts = 0, shutouts = 0;
  const margins: number[] = [];
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const s = sched[i % sched.length];
    const game: Game = { id: `c${i}`, season: 2026, week: s.week, date: s.date, home: s.home, away: s.away, type: 'REG', played: false };
    const box = simulateGame(state, game);
    const hs = game.homeScore!, as = game.awayScore!;
    if (hs > as) homeW++; else if (hs === as) ties++;
    if (game.ot) ot++;
    margins.push(hs - as); maxPts = Math.max(maxPts, hs, as); if (!hs || !as) shutouts++;
    scores[hs] = (scores[hs] || 0) + 1; scores[as] = (scores[as] || 0) + 1;
    const d = top30[s.home] - top30[s.away];
    if (Math.abs(d) >= 0.5) { favN++; if ((d > 0) === (hs > as) && hs !== as) fav++; else if (hs === as) fav += 0.5; }
    if (Math.abs(d) >= 1.5 && Math.abs(d) <= 2.6) { fav2N++; if ((d > 0) === (hs > as) && hs !== as) fav2++; else if (hs === as) fav2 += 0.5; }
    drives += box.drives!.length;
    for (const id of [s.home, s.away]) {
      const st = box.team[id] as SimTeamStats;
      for (const k in st) add(k, (st as any)[k]);
      tg[id] = (tg[id] || 0) + 1; tpf[id] = (tpf[id] || 0) + st.pts;
      const mine = id === s.home ? hs : as, theirs = id === s.home ? as : hs; tw[id] = (tw[id] || 0) + (mine > theirs ? 1 : mine === theirs ? 0.5 : 0);
    }
    for (const pid in box.players) { const l = box.players[pid]; const a = ptot[pid] ||= {}; for (const k in l) a[k] = (a[k] || 0) + l[k]; }
    for (const inj of box.injuries!) weeks.push(inj.weeks);
  }
  const ms = (performance.now() - t0) / N; const n = N * 2; const a = (k: string) => T[k] / n;
  const f = (x: number, d = 2) => x.toFixed(d);
  console.log(`games ${N}, ${f(ms, 3)} ms/game`);
  const rows: [string, number, string][] = [
    ['points / team', a('pts'), '21.5-23.5'], ['plays / team', a('plays'), '61-65'], ['pass att', a('passAtt'), '32-35'], ['completion %', 100 * T.passCmp / T.passAtt, '63-66'],
    ['net pass yds', a('passYds'), '210-230'], ['yards / att (gross)', (T.passYds + T.sackYds) / T.passAtt, '6.9-7.4'], ['rush att', a('rushAtt'), '26-29'], ['yards / carry', T.rushYds / T.rushAtt, '4.2-4.5'],
    ['sacks', a('sacks'), '2.3-2.7'], ['interceptions', a('intThrown'), '0.7-0.9'], ['fumbles lost', a('fumLost'), '0.4-0.55'], ['penalties', a('pen'), '5.5-7'], ['penalty yds', a('penYds'), '45-55'],
    ['3rd down %', 100 * T.thirdConv / T.thirdAtt, '38-41'], ['4th down att', a('fourthAtt'), '~1.2-1.5'], ['4th down %', 100 * T.fourthConv / T.fourthAtt, '~50-55'], ['FG %', 100 * T.fgm / T.fga, '84-87'], ['FG att', a('fga'), '~1.9-2.1'],
    ['punts', a('punts'), '3.6-4.3'], ['first downs', a('firstDowns'), '~19.5-21'], ['total yds', a('yds'), '~325-345'], ['TDs', a('tds'), '~2.5-2.7'], ['turnovers', a('to'), '~1.2-1.4'], ['TOP (min)', a('top') / 60, '~30'],
    ['drives / team', drives / n, '~10.5-11.5'], ['injuries / team', weeks.length / n, '0.35-0.5'],
  ];
  for (const [k, v, t] of rows) console.log(`${k.padEnd(22)} ${f(v).padStart(8)}   target ${t}`);
  console.log(`home win % ${f(100 * (homeW + ties / 2) / N)} (53-57)   tie % ${f(100 * ties / N)} (<1)   OT % ${f(100 * ot / N)} (~5-6)   shutout games % ${f(100 * shutouts / N)}  max pts ${maxPts}`);
  const allS: number[] = []; for (const k in scores) for (let i = 0; i < scores[k]; i++) allS.push(+k); const mS = allS.reduce((x, y) => x + y, 0) / allS.length; console.log(`team points sd ${f(Math.sqrt(allS.reduce((x, y) => x + (y - mS) ** 2, 0) / allS.length))} (~10)`);
  const sd = Math.sqrt(margins.reduce((s, m) => s + m * m, 0) / N); console.log(`margin sd ${f(sd)} (~13.5)   avg home margin ${f(margins.reduce((s, m) => s + m, 0) / N)} (1.5-2)`);
  console.log(`better top-30 roster wins: all (diff>=0.5) ${f(100 * fav / favN)}% of ${favN};  diff 1.5-2.6: ${f(100 * fav2 / fav2N)}% of ${fav2N} (target 60-65)`);
  const w = weeks.slice().sort((x, y) => x - y); const sh = (lo: number, hi: number) => f(100 * w.filter(x => x >= lo && x <= hi).length / w.length, 1);
  console.log(`injury weeks: 1-3 ${sh(1, 3)}%  4-8 ${sh(4, 8)}%  9-19 ${sh(9, 19)}%  20+ ${sh(20, 99)}%`);
  const common = Object.entries(scores).sort((x, y) => y[1] - x[1]).slice(0, 8).map(x => x[0]).join(', '); console.log(`most common team scores: ${common}`);
  // team spread
  const tl = Object.keys(tg).map(id => ({ id, w: tw[id] / tg[id], pf: tpf[id] / tg[id] })).sort((x, y) => y.w - x.w);
  console.log('best/worst teams by win%: ' + [...tl.slice(0, 4), ...tl.slice(-4)].map(x => `${x.id} ${f(x.w * 17, 1)}W ${f(x.pf, 1)}ppg (top30 ${f(top30[x.id], 1)})`).join(' | '));
  // individual spread, per 17 games
  const P = (id: string) => state.players[id] as Player; const per17 = (id: string, k: string) => (ptot[id][k] || 0) / ptot[id].g * 17;
  const qbs = Object.keys(ptot).filter(id => P(id).pos === 'QB' && (ptot[id].att || 0) / ptot[id].g > 20);
  const band = (name: string, sel: (p: Player) => boolean) => {
    const l = qbs.filter(id => sel(P(id))); if (!l.length) return; const s = (k: string) => l.reduce((x, id) => x + (ptot[id][k] || 0), 0);
    console.log(`${name} (${l.length}): cmp% ${f(100 * s('cmp') / s('att'), 1)}  Y/A ${f(s('pyd') / s('att'))}  TD% ${f(100 * s('ptd') / s('att'), 1)}  INT% ${f(100 * s('int') / s('att'), 1)}  sack% ${f(100 * s('sk') / (s('att') + s('sk')), 1)}  yds/g ${f(s('pyd') / s('g'), 0)}  team ppg ${f(l.reduce((x, id) => x + tpf[P(id).team!] / tg[P(id).team!], 0) / l.length, 1)}`);
  };
  band('QB ovr 90+', p => p.ovr >= 90); band('QB ovr 80-89', p => p.ovr >= 80 && p.ovr < 90); band('QB ovr 74-79', p => p.ovr >= 74 && p.ovr < 80); band('QB ovr <=73', p => p.ovr <= 73);
  const top = (title: string, pos: string[], k: string, cols: string[], nTop = 6) => {
    const l = Object.keys(ptot).filter(id => pos.includes(P(id).pos) && ptot[id].g >= 20).sort((x, y) => per17(y, k) - per17(x, k)).slice(0, nTop);
    console.log(title + ': ' + l.map(id => `${P(id).name} (${P(id).team} ${P(id).ovr}) ${cols.map(c => `${Math.round(per17(id, c))} ${c}`).join(' ')}`).join(' | '));
  };
  top('QB by yds/17', ['QB'], 'pyd', ['att', 'pyd', 'ptd', 'int', 'ryd']);
  top('Top WR/TE', ['WR', 'TE'], 'recyd', ['tgt', 'rec', 'recyd', 'rectd'], 8);
  top('Top TE', ['TE'], 'recyd', ['tgt', 'rec', 'recyd', 'rectd'], 3);
  top('Top RB', ['RB'], 'ryd', ['car', 'ryd', 'rtd', 'rec', 'recyd'], 8);
  top('Top sacks', ['EDGE', 'DT', 'LB'], 'sacks', ['sacks', 'tkl', 'snaps'], 8);
  top('Top DT sacks', ['DT'], 'sacks', ['sacks', 'tkl', 'snaps'], 3);
  top('Top tacklers', ['LB', 'S', 'CB'], 'tkl', ['tkl', 'ints', 'pd'], 5);
  top('Top INT', ['CB', 'S', 'LB'], 'ints', ['ints', 'pd', 'tkl'], 5);
  top('OL sacks allowed', ['OT', 'OG', 'C'], 'sacksAllowed', ['sacksAllowed', 'pressuresAllowed', 'snaps'], 4);
  const posAvg = (pos: string, k: string) => { const l = Object.keys(ptot).filter(id => P(id).pos === pos); return l.reduce((x, id) => x + (ptot[id][k] || 0), 0) / n; };
  console.log(`per team-game: WR tgt ${f(posAvg('WR', 'tgt'), 1)} TE tgt ${f(posAvg('TE', 'tgt'), 1)} RB tgt ${f(posAvg('RB', 'tgt'), 1)} | QB car ${f(posAvg('QB', 'car'), 1)} QB ryd ${f(posAvg('QB', 'ryd'), 1)} | tackles ${f(['EDGE', 'DT', 'LB', 'CB', 'S'].reduce((x, p) => x + posAvg(p, 'tkl'), 0), 1)} | pd ${f(['LB', 'CB', 'S'].reduce((x, p) => x + posAvg(p, 'pd'), 0), 1)} | KR ${f(T.dummy || Object.keys(ptot).reduce((x, id) => x + (ptot[id].kr || 0), 0) / n, 1)} PR ${f(Object.keys(ptot).reduce((x, id) => x + (ptot[id].pr || 0), 0) / n, 1)}`);
  const u = teamUnitRatings(state, 'KC'); console.log('KC unit ratings', JSON.stringify(u));
}
if (process.argv[1] && process.argv[1].includes('calibrate-sim')) main();
