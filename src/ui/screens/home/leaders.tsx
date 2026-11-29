// League leaders: top-10 tables from player.stats for a season (regular season or playoffs).
import { useMemo, useState } from 'preact/hooks';
import { useGame } from '../../store';
import { Panel, PlayerLink, TeamLink, Select } from '../../kit';
import type { Player, SeasonStatLine } from '../../../engine/types';
import { fmtN, passerRating, statSeason, ver } from './util';

interface Cat { id: string; title: string; label: string; val: (l: SeasonStatLine) => number; fmt?: (v: number) => string; ok?: (l: SeasonStatLine, maxG: number) => boolean; extra: [string, (l: SeasonStatLine) => string][] }
const n = (l: SeasonStatLine, k: string) => l[k] ?? 0;
const per = (l: SeasonStatLine, a: string, b: string) => (n(l, b) ? (n(l, a) / n(l, b)).toFixed(1) : '-');
const CATS: Cat[] = [
  { id: 'pyd', title: 'Passing yards', label: 'Yds', val: l => n(l, 'pyd'), extra: [['Cmp/Att', l => `${n(l, 'cmp')}/${n(l, 'att')}`], ['TD', l => fmtN(n(l, 'ptd'))], ['Int', l => fmtN(n(l, 'int'))]] },
  { id: 'ptd', title: 'Passing touchdowns', label: 'TD', val: l => n(l, 'ptd'), extra: [['Yds', l => fmtN(n(l, 'pyd'))], ['Int', l => fmtN(n(l, 'int'))]] },
  { id: 'rate', title: 'Passer rating', label: 'Rating', val: passerRating, fmt: v => v.toFixed(1), ok: (l, g) => n(l, 'att') >= Math.max(10, 14 * g), extra: [['Att', l => fmtN(n(l, 'att'))], ['Yds/Att', l => per(l, 'pyd', 'att')]] },
  { id: 'ryd', title: 'Rushing yards', label: 'Yds', val: l => n(l, 'ryd'), extra: [['Att', l => fmtN(n(l, 'car'))], ['Avg', l => per(l, 'ryd', 'car')], ['TD', l => fmtN(n(l, 'rtd'))]] },
  { id: 'rtd', title: 'Rushing touchdowns', label: 'TD', val: l => n(l, 'rtd'), extra: [['Att', l => fmtN(n(l, 'car'))], ['Yds', l => fmtN(n(l, 'ryd'))]] },
  { id: 'recyd', title: 'Receiving yards', label: 'Yds', val: l => n(l, 'recyd'), extra: [['Rec', l => fmtN(n(l, 'rec'))], ['Avg', l => per(l, 'recyd', 'rec')], ['TD', l => fmtN(n(l, 'rectd'))]] },
  { id: 'rec', title: 'Receptions', label: 'Rec', val: l => n(l, 'rec'), extra: [['Tgt', l => fmtN(n(l, 'tgt'))], ['Yds', l => fmtN(n(l, 'recyd'))]] },
  { id: 'rectd', title: 'Receiving touchdowns', label: 'TD', val: l => n(l, 'rectd'), extra: [['Rec', l => fmtN(n(l, 'rec'))], ['Yds', l => fmtN(n(l, 'recyd'))]] },
  { id: 'sacks', title: 'Sacks', label: 'Sacks', val: l => n(l, 'sacks'), fmt: v => v.toFixed(1), extra: [['QB Hits', l => fmtN(n(l, 'qbh'))], ['TFL', l => fmtN(n(l, 'tfl'))]] },
  { id: 'tkl', title: 'Tackles', label: 'Tkl', val: l => n(l, 'tkl'), extra: [['TFL', l => fmtN(n(l, 'tfl'))], ['FF', l => fmtN(n(l, 'ff'))]] },
  { id: 'ints', title: 'Interceptions', label: 'Int', val: l => n(l, 'ints'), extra: [['PD', l => fmtN(n(l, 'pd'))], ['Tkl', l => fmtN(n(l, 'tkl'))]] },
  { id: 'fgm', title: 'Field goals made', label: 'FG', val: l => n(l, 'fgm'), extra: [['Att', l => fmtN(n(l, 'fga'))], ['Long', l => fmtN(n(l, 'fgLong'))], ['XP', l => `${n(l, 'xpm')}/${n(l, 'xpa')}`]] },
];

export function Leaders() {
  const s = useGame();
  const keys = useMemo(() => {
    const set = new Set<string>(); for (const id in s.players) for (const k in s.players[id].stats) set.add(k);
    set.add(String(statSeason(s)));
    return [...set].sort((a, b) => parseInt(b) - parseInt(a) || a.length - b.length);
  }, [ver()]);
  const [key, setKey] = useState(String(statSeason(s)));
  const cur = keys.includes(key) ? key : keys[0];
  const boards = useMemo(() => {
    const pool: { p: Player; l: SeasonStatLine }[] = []; let maxG = 0;
    for (const id in s.players) { const p = s.players[id]; const l = p.stats[cur]; if (l) { pool.push({ p, l }); if ((l.g ?? 0) > maxG) maxG = l.g; } }
    return CATS.map(c => ({ c, rows: pool.filter(x => c.val(x.l) > 0 && (!c.ok || c.ok(x.l, maxG))).sort((a, b) => c.val(b.l) - c.val(a.l)).slice(0, 10) }));
  }, [cur, ver()]);
  const label = (k: string) => (k.endsWith('P') ? `${k.slice(0, -1)} playoffs` : `${k} regular season`);
  return (
    <div class="stack">
      <Panel>
        <div class="row"><label for="leaders-season" class="muted">Season</label><Select id="leaders-season" value={cur} options={keys.map(k => ({ value: k, label: label(k) }))} onChange={setKey} />
          <span class="dim small">Passer rating needs at least 14 attempts for each game played. Your club's players are highlighted.</span></div>
      </Panel>
      <div class="grid cols-3">
        {boards.map(({ c, rows }) => (
          <Panel title={c.title} flush key={c.id}>
            <div class="scroll-x"><table class="t">
              <thead><tr><th class="r" style={{ width: '28px' }}>#</th><th>Player</th><th>Team</th><th class="r">{c.label}</th>{c.extra.map(([h]) => <th class="r">{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.p.id} class={r.p.team === s.userTeam ? 'sel' : ''}>
                    <td class="r dim">{i + 1}</td><td><PlayerLink id={r.p.id} /> <span class="dim small">{r.p.pos}</span></td><td><TeamLink id={r.p.team} /></td>
                    <td class="r bold">{c.fmt ? c.fmt(c.val(r.l)) : fmtN(c.val(r.l))}</td>{c.extra.map(([, f]) => <td class="r muted">{f(r.l)}</td>)}
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={4 + c.extra.length} class="dim" style={{ padding: '10px' }}>No statistics yet for this season.</td></tr>}
              </tbody>
            </table></div>
          </Panel>
        ))}
      </div>
    </div>
  );
}
