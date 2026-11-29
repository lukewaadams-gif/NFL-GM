// Scores & Schedule, and the box score.
import { useMemo, useState } from 'preact/hooks';
import { useGame, go, G } from '../../store';
import { Panel, Table, TeamLink, PlayerLink, KV, type Col } from '../../kit';
import { fmtDate } from '../../../engine/util';
import { recordStr } from '../../../engine/standings';
import type { Game, SeasonStatLine, TeamGameStats } from '../../../engine/types';
import { Chip, fmtN, fmtTime, gameLabel, passerRating, ROUND_LABEL, seasonGames } from './util';

/** Line score by quarter for a played game. */
export function LineScore({ g }: { g: Game }) {
  const s = useGame();
  const q = g.quarters ?? [[], []]; const n = Math.max(4, q[0].length, q[1].length);
  const heads = Array.from({ length: n }, (_, i) => (i < 4 ? String(i + 1) : 'OT'));
  const line = (id: string, qs: number[], total: number, won: boolean) => (
    <tr>
      <td class={won ? 'win' : ''}><TeamLink id={id} full /> <span class="dim small">{recordStr(s.teams[id].record)}</span></td>
      {heads.map((_, i) => <td class="r">{qs[i] ?? 0}</td>)}
      <td class={`r tot ${won ? 'win' : ''}`}>{total}</td>
    </tr>
  );
  const hs = g.homeScore ?? 0, as = g.awayScore ?? 0;
  return (
    <div class="scroll-x">
      <table class="t plain home-linescore">
        <thead><tr><th>{g.ot ? 'Final (overtime)' : 'Final'}</th>{heads.map(h => <th class="r">{h}</th>)}<th class="r tot">T</th></tr></thead>
        <tbody>{line(g.away, q[1], as, as > hs)}{line(g.home, q[0], hs, hs > as)}</tbody>
      </table>
    </div>
  );
}

function GameCard({ g }: { g: Game }) {
  const s = useGame(); const mine = g.home === s.userTeam || g.away === s.userTeam;
  const hs = g.homeScore ?? 0, as = g.awayScore ?? 0;
  const line = (id: string, score: number, lose: boolean, at: string) => (
    <div class={`line ${g.played && lose ? 'lose' : ''}`}>
      <span class="nm"><span class="dim small">{at} </span><TeamLink id={id} full /> <span class="dim small">{g.type === 'REG' ? recordStr(s.teams[id].record) : ''}</span></span>
      {g.played && <span class="sc">{score}</span>}
    </div>
  );
  return (
    <div class={`home-gamecard ${g.played ? 'played' : ''} ${mine ? 'mine' : ''}`} onClick={() => g.played && go('game', { id: g.id })}>
      {line(g.away, as, as < hs, '')}
      {line(g.home, hs, hs < as, 'at')}
      <div class="row small" style={{ marginTop: '3px' }}>
        {g.played
          ? <><span class="muted grow">{g.ot ? 'Final (overtime)' : 'Final'} · {fmtDate(g.date, false)}</span><a class="link">Box score</a></>
          : <span class="muted">{fmtDate(g.date)}{g.time ? ` · ${fmtTime(g.time)}` : ''}</span>}
      </div>
    </div>
  );
}

export function Scores({ week }: { week?: string | number }) {
  const s = useGame();
  const games = seasonGames(s);
  const weeks = useMemo(() => [...new Set(games.map(g => g.week))].sort((a, b) => a - b), [games.length]);
  const fallback = weeks.includes(s.week) ? s.week : (games.find(g => !g.played)?.week ?? weeks[weeks.length - 1] ?? 1);
  const [sel, setSel] = useState<number>(week != null && weeks.includes(Number(week)) ? Number(week) : fallback);
  const list = games.filter(g => g.week === sel);
  const label = (w: number) => { const g = games.find(x => x.week === w); return g && g.type !== 'REG' ? ROUND_LABEL[g.type] : String(w); };
  const playing = new Set(list.flatMap(g => [g.home, g.away]));
  const byes = list.length && list[0].type === 'REG' ? Object.keys(s.teams).filter(id => !playing.has(id)).sort() : [];
  const days = [...new Set(list.map(g => g.date))].sort();
  const reg = weeks.filter(w => w <= 18), post = weeks.filter(w => w > 18);
  return (
    <div class="stack">
      <Panel title={`Scores & Schedule: ${games[0]?.season ?? s.season} season`}>
        <div class="row tight">
          <span class="muted small">Week</span>
          {reg.map(w => <Chip id={`scores-week-${w}`} on={sel === w} onClick={() => setSel(w)}>{w}</Chip>)}
          {post.length > 0 && <span class="muted small" style={{ marginLeft: '8px' }}>Playoffs</span>}
          {post.map(w => <Chip id={`scores-week-${w}`} on={sel === w} onClick={() => setSel(w)}>{label(w)}</Chip>)}
        </div>
        {!post.length && <div class="dim small" style={{ marginTop: '6px' }}>Playoff rounds appear here once the bracket is set.</div>}
      </Panel>
      {days.map(d => (
        <div class="stack" style={{ gap: '6px' }}>
          <h3 class="muted">{fmtDate(d)}</h3>
          <div class="grid cols-4">{list.filter(g => g.date === d).map(g => <GameCard g={g} key={g.id} />)}</div>
        </div>
      ))}
      {!list.length && <Panel><span class="dim">No games are scheduled for this week.</span></Panel>}
      {byes.length > 0 && <Panel title="On a bye"><div class="row">{byes.map(id => <TeamLink id={id} full />)}</div></Panel>}
    </div>
  );
}

// ---------------------------------------------------------------- box score
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
function teamStatRows(a: TeamGameStats, h: TeamGameStats): [string, string, string][] {
  const opt = (x: number | undefined) => (x == null ? '-' : String(x));
  const rows: [string, string, string][] = [
    ['Total yards', String(a.yds), String(h.yds)],
    ['Plays', String(a.plays), String(h.plays)],
    ['Yards per play', a.plays ? (a.yds / a.plays).toFixed(1) : '-', h.plays ? (h.yds / h.plays).toFixed(1) : '-'],
    ['First downs', String(a.firstDowns), String(h.firstDowns)],
    ['Passing yards', String(a.passYds), String(h.passYds)],
  ];
  if (a.passAtt != null || h.passAtt != null) rows.push(['Completions / attempts', `${opt(a.passCmp)} / ${opt(a.passAtt)}`, `${opt(h.passCmp)} / ${opt(h.passAtt)}`]);
  rows.push(['Rushing yards', String(a.rushYds), String(h.rushYds)]);
  if (a.rushAtt != null || h.rushAtt != null) rows.push(['Rushing attempts', opt(a.rushAtt), opt(h.rushAtt)]);
  rows.push(
    ['Third downs', `${a.thirdConv} of ${a.thirdAtt}`, `${h.thirdConv} of ${h.thirdAtt}`],
    ['Fourth downs', `${a.fourthConv} of ${a.fourthAtt}`, `${h.fourthConv} of ${h.fourthAtt}`],
    ['Turnovers', String(a.to), String(h.to)],
    ['Sacks made', String(a.sacks), String(h.sacks)],
    ['Penalties', `${a.pen} for ${a.penYds} yards`, `${h.pen} for ${h.penYds} yards`],
    ['Punts', String(a.punts), String(h.punts)],
    ['Time of possession', clock(a.top), clock(h.top)],
  );
  if (a.fga != null || h.fga != null) rows.push(['Field goals', `${opt(a.fgm)} of ${opt(a.fga)}`, `${opt(h.fgm)} of ${opt(h.fga)}`]);
  return rows;
}

interface PRow { id: string; l: SeasonStatLine }
const n = (l: SeasonStatLine, k: string) => l[k] ?? 0;
const num = (key: string, label: string, title?: string): Col<PRow> => ({ key, label, title, align: 'r', sort: r => n(r.l, key), render: r => fmtN(n(r.l, key)) });
const who: Col<PRow> = { key: 'name', label: 'Player', render: r => <><PlayerLink id={r.id} /> <span class="dim small">{G().players[r.id]?.pos ?? ''}</span></> };
const avg = (key: string, label: string, a: string, b: string): Col<PRow> => ({ key, label, align: 'r', sort: r => (n(r.l, b) ? n(r.l, a) / n(r.l, b) : 0), render: r => (n(r.l, b) ? (n(r.l, a) / n(r.l, b)).toFixed(1) : '-') });
const SECTIONS: { title: string; has: (l: SeasonStatLine) => boolean; sort: string; cols: Col<PRow>[] }[] = [
  { title: 'Passing', has: l => n(l, 'att') > 0, sort: 'pyd', cols: [who, { key: 'ca', label: 'Cmp/Att', align: 'r', render: r => `${n(r.l, 'cmp')}/${n(r.l, 'att')}` }, num('pyd', 'Yds'), avg('ypa', 'Avg', 'pyd', 'att'), num('ptd', 'TD'), num('int', 'Int'), num('sk', 'Sacked'), { key: 'rate', label: 'Rating', align: 'r', sort: r => passerRating(r.l), render: r => passerRating(r.l).toFixed(1) }] },
  { title: 'Rushing', has: l => n(l, 'car') > 0, sort: 'ryd', cols: [who, num('car', 'Att'), num('ryd', 'Yds'), avg('ypc', 'Avg', 'ryd', 'car'), num('rtd', 'TD'), num('fum', 'Fum')] },
  { title: 'Receiving', has: l => n(l, 'tgt') > 0 || n(l, 'rec') > 0, sort: 'recyd', cols: [who, num('tgt', 'Tgt', 'Targets'), num('rec', 'Rec'), num('recyd', 'Yds'), avg('ypr', 'Avg', 'recyd', 'rec'), num('rectd', 'TD')] },
  { title: 'Defence', has: l => n(l, 'tkl') + n(l, 'sacks') + n(l, 'ints') + n(l, 'pd') + n(l, 'ff') + n(l, 'qbh') > 0, sort: 'tkl', cols: [who, num('tkl', 'Tkl', 'Tackles'), num('tfl', 'TFL', 'Tackles for loss'), num('sacks', 'Sacks'), num('qbh', 'QB Hits'), num('ints', 'Int'), num('pd', 'PD', 'Passes defended'), num('ff', 'FF', 'Forced fumbles')] },
  { title: 'Kicking and punting', has: l => n(l, 'fga') + n(l, 'xpa') + n(l, 'punts') > 0, sort: 'fgm', cols: [who, { key: 'fg', label: 'FG', align: 'r', render: r => `${n(r.l, 'fgm')}/${n(r.l, 'fga')}` }, num('fgLong', 'Long'), { key: 'xp', label: 'XP', align: 'r', render: r => `${n(r.l, 'xpm')}/${n(r.l, 'xpa')}` }, num('punts', 'Punts'), avg('pavg', 'Punt Avg', 'puntyd', 'punts')] },
];

function TeamPlayers({ title, rows }: { title: any; rows: PRow[] }) {
  return (
    <Panel title={title} flush>
      {SECTIONS.map(sec => {
        const list = rows.filter(r => sec.has(r.l)); if (!list.length) return null;
        return <div><div class="muted small bold" style={{ padding: '6px 10px 2px' }}>{sec.title}</div><Table rows={list} cols={sec.cols} initialSort={sec.sort} rowKey={r => r.id} plain /></div>;
      })}
    </Panel>
  );
}

function spot(yd: number) { return yd === 50 ? 'Midfield' : yd < 50 ? `Own ${yd}` : `Opp ${100 - yd}`; }
function Pbp({ lines }: { lines: string[] }) {
  return (
    <div class="home-pbp" id="game-pbp">
      {lines.map((t, i) => {
        const x = t.trim();
        const cls = x.startsWith('---') ? 'q' : x.startsWith('SCORE') ? 'score' : x.startsWith('Drive:') ? 'drive' : x.startsWith('INJURY') ? 'inj' : x.startsWith('PENALTY') || x.startsWith('Timeout') ? 'pen' : x.startsWith('FINAL') ? 'q' : '';
        return <div class={cls} key={i}>{x.startsWith('---') ? x.replace(/^-+\s*/, '').replace(/\s*-+/, ' · ').replace(/ · $/, '') : x}</div>;
      })}
    </div>
  );
}

export function GameScreen({ id }: { id?: string }) {
  const s = useGame();
  const g = s.games.find(x => x.id === String(id));
  if (!g) return <Panel title="Box score"><span class="dim">This game could not be found. Open Scores & Schedule and pick a game.</span> <button class="btn sm" onClick={() => go('scores')}>Open Scores & Schedule</button></Panel>;
  if (!g.played) {
    return (
      <Panel title={`${gameLabel(g)}: ${s.teams[g.away].name} at ${s.teams[g.home].name}`}>
        <KV rows={[['Kickoff', `${fmtDate(g.date)}${g.time ? `, ${fmtTime(g.time)}` : ''}`], ['Away', <><TeamLink id={g.away} full /> ({recordStr(s.teams[g.away].record)})</>], ['Home', <><TeamLink id={g.home} full /> ({recordStr(s.teams[g.home].record)})</>]]} />
        <div class="dim" style={{ marginTop: '8px' }}>This game has not been played yet. The box score appears here afterwards.</div>
      </Panel>
    );
  }
  const box = g.box; const a = box?.team[g.away], h = box?.team[g.home];
  const ids = box ? Object.keys(box.players) : [];
  const side = (t: string) => ids.filter(pid => s.players[pid]?.team === t).map(pid => ({ id: pid, l: box!.players[pid] }));
  const others = ids.filter(pid => { const t = s.players[pid]?.team; return t !== g.home && t !== g.away; }).map(pid => ({ id: pid, l: box!.players[pid] }));
  const drives = box?.drives ?? [];
  const col = (t: string) => (t === g.home ? 'var(--info)' : 'var(--warn)');
  return (
    <div class="stack">
      <Panel title={`${gameLabel(g)}: ${s.teams[g.away].name} at ${s.teams[g.home].name}`} right={<span class="muted small">{fmtDate(g.date)}{g.attendance ? ` · Attendance ${g.attendance.toLocaleString('en-US')}` : ''}</span>}>
        <LineScore g={g} />
        {box?.potg && <div style={{ marginTop: '8px' }}><span class="muted">Player of the game: </span>{s.players[box.potg] ? <PlayerLink id={box.potg} /> : box.potg}</div>}
      </Panel>
      <div class="grid cols-2">
        <Panel title="Team statistics" flush>
          {a && h ? (
            <div class="scroll-x"><table class="t plain">
              <thead><tr><th></th><th class="r">{g.away}</th><th class="r">{g.home}</th></tr></thead>
              <tbody>{teamStatRows(a, h).map(([k, x, y]) => <tr><td class="muted">{k}</td><td class="r">{x}</td><td class="r">{y}</td></tr>)}</tbody>
            </table></div>
          ) : <div class="dim" style={{ padding: '10px' }}>Team statistics were not kept for this game.</div>}
        </Panel>
        <div class="stack">
          <Panel title="Scoring summary" flush>
            {box?.scoring?.length ? (
              <div class="scroll-x"><table class="t plain">
                <thead><tr><th>Time</th><th>Team</th><th>Play</th><th class="r">Score</th></tr></thead>
                <tbody>{box.scoring.map(line => { const [when, play, score] = line.split(' — '); const m = /^(\w+): (.*)$/.exec(play ?? ''); return <tr><td class="muted">{when}</td><td>{m ? <TeamLink id={m[1]} /> : ''}</td><td style={{ whiteSpace: 'normal' }}>{m ? m[2] : play}</td><td class="r">{score ?? ''}</td></tr>; })}</tbody>
              </table></div>
            ) : <div class="dim" style={{ padding: '10px' }}>No scoring plays.</div>}
          </Panel>
          {(box?.injuries?.length ?? 0) > 0 && (
            <Panel title="Injuries" flush>
              <div class="scroll-x"><table class="t plain">
                <thead><tr><th>Player</th><th>Team</th><th>Injury</th><th class="r">Expected absence</th></tr></thead>
                <tbody>{box!.injuries!.map(i => <tr><td><PlayerLink id={i.pid} /> <span class="dim small">{s.players[i.pid]?.pos}</span></td><td><TeamLink id={s.players[i.pid]?.team} /></td><td>{i.desc}</td><td class="r">{i.weeks >= 20 ? 'Season' : i.weeks <= 0 ? 'Day to day' : `${i.weeks} week${i.weeks === 1 ? '' : 's'}`}</td></tr>)}</tbody>
              </table></div>
            </Panel>
          )}
        </div>
      </div>
      {ids.length > 0 ? (
        <div class="grid cols-2">
          <TeamPlayers title={<>{s.teams[g.away].name}: player statistics</>} rows={side(g.away)} />
          <TeamPlayers title={<>{s.teams[g.home].name}: player statistics</>} rows={side(g.home)} />
          {others.length > 0 && <TeamPlayers title="Players no longer with either club" rows={others} />}
        </div>
      ) : (
        <Panel title="Player statistics"><span class="dim">Individual stat lines are not stored for this game. They are kept for your club's games and for every playoff game; other games keep the team statistics and the scoring summary.</span></Panel>
      )}
      {drives.length > 0 && (
        <Panel title="Drive chart" flush>
          <div class="scroll-x" style={{ maxHeight: '420px', overflowY: 'auto' }}><table class="t plain">
            <thead><tr><th>Team</th><th>Quarter</th><th>Started</th><th class="r">Plays</th><th class="r">Yards</th><th>Result</th><th style={{ width: '30%' }}>Field (own goal line to opponent's)</th></tr></thead>
            <tbody>{drives.map(d => {
              const end = Math.max(0, Math.min(100, d.start + d.yds)); const lo = Math.min(d.start, end), w = Math.abs(end - d.start);
              const good = /touchdown|field goal(?! missed)/i.test(d.result) && !/miss|no good|block/i.test(d.result);
              return <tr><td><TeamLink id={d.team} /></td><td>{d.q <= 4 ? d.q : 'OT'}</td><td>{spot(d.start)}</td><td class="r">{d.plays}</td><td class="r">{d.yds}</td><td class={good ? 'good' : ''}>{d.result}</td><td><div class="home-field"><i style={{ left: `${lo}%`, width: `${w}%`, background: col(d.team) }} /></div></td></tr>;
            })}</tbody>
          </table></div>
        </Panel>
      )}
      {box?.pbp?.length ? <Panel title="Play-by-play" right={<span class="muted small">{box.pbp.length} lines</span>}><Pbp lines={box.pbp} /></Panel> : null}
    </div>
  );
}
