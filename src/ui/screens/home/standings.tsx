// League standings by division, with the playoff picture for each conference.
import { useMemo } from 'preact/hooks';
import { useGame } from '../../store';
import { Panel, Table, Pill, TeamLink, type Col } from '../../kit';
import { conferenceSeeds, divisionStandings, DIVS, type StandRow } from '../../../engine/standings';
import type { GameState } from '../../../engine/types';
import { pct3, streakStr, ver } from './util';

function cols(s: GameState, seeds: Record<string, number>, first: string): Col<StandRow>[] {
  const rec = (r: StandRow) => s.teams[r.id].record;
  return [
    { key: 'team', label: first, width: '30%', sort: r => s.teams[r.id].name, render: r => <><TeamLink id={r.id} full />{seeds[r.id] <= 7 ? <span class="dim small"> ({seeds[r.id]})</span> : null}{s.teams[r.id].eliminated ? <span class="dim small"> e</span> : null}</> },
    { key: 'w', label: 'W', align: 'r', width: '5%', sort: r => r.w, render: r => r.w },
    { key: 'l', label: 'L', align: 'r', width: '5%', sort: r => r.l, render: r => r.l },
    { key: 't', label: 'T', align: 'r', width: '5%', sort: r => r.t, render: r => r.t },
    { key: 'pct', width: '7.5%', label: 'Pct', align: 'r', sort: r => r.pct, render: r => pct3(r.pct) },
    { key: 'pf', width: '7.5%', label: 'PF', title: 'Points for', align: 'r', sort: r => r.pf, render: r => r.pf },
    { key: 'pa', width: '7.5%', label: 'PA', title: 'Points against', align: 'r', sort: r => r.pa, render: r => r.pa },
    { key: 'diff', width: '7.5%', label: 'Diff', title: 'Point differential', align: 'r', sort: r => r.pf - r.pa, render: r => { const d = r.pf - r.pa; return <span class={d > 0 ? 'good' : d < 0 ? 'bad' : ''}>{d > 0 ? '+' : ''}{d}</span>; } },
    { key: 'div', width: '7.5%', label: 'Div', title: 'Division record', align: 'r', sort: r => r.divPct, render: r => `${rec(r).divW}-${rec(r).divL}` },
    { key: 'conf', width: '7.5%', label: 'Conf', title: 'Conference record', align: 'r', sort: r => r.confPct, render: r => `${rec(r).confW}-${rec(r).confL}` },
    { key: 'strk', width: '7.5%', label: 'Streak', align: 'r', sort: r => rec(r).streak, render: r => streakStr(rec(r).streak) },
  ];
}

const SEED_NOTE = ['', 'Division leader, first-round bye', 'Division leader', 'Division leader', 'Division leader', 'Wild card', 'Wild card', 'Wild card'];

export function Standings() {
  const s = useGame();
  const data = useMemo(() => (['AFC', 'NFC'] as const).map(conf => ({ conf, seeds: conferenceSeeds(s, conf), divs: DIVS.map(d => ({ d, rows: divisionStandings(s, conf, d) })) })), [ver()]);
  return (
    <div class="grid cols-2">
      {data.map(({ conf, seeds, divs }) => {
        const seedOf: Record<string, number> = {}; seeds.forEach((r, i) => { seedOf[r.id] = i + 1; });
        const seedCols: Col<StandRow>[] = [
          { key: 'seed', label: 'Seed', align: 'r', width: '44px', render: (_, i) => <b>{i + 1}</b> },
          { key: 'team', label: 'Team', render: r => <TeamLink id={r.id} full /> },
          { key: 'rec', label: 'Record', align: 'r', render: r => `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}` },
          { key: 'pct', label: 'Pct', align: 'r', render: r => pct3(r.pct) },
          { key: 'conf', label: 'Conf', align: 'r', render: r => `${s.teams[r.id].record.confW}-${s.teams[r.id].record.confL}` },
          { key: 'note', label: 'Position', render: (_, i) => (i < 7 ? <Pill kind={i < 4 ? 'good' : 'info'}>{SEED_NOTE[i + 1]}</Pill> : <span class="dim">In the hunt</span>) },
        ];
        return (
          <div class="stack" key={conf}>
            <Panel title={`${conf} playoff picture`} flush right={<span class="muted small">Seven clubs qualify; the first seed has a bye</span>}>
              <Table rows={seeds.slice(0, 10)} cols={seedCols} selected={r => r.id === s.userTeam} rowKey={r => r.id} plain />
            </Panel>
            {divs.map(({ d, rows }) => (
              <Panel flush key={d}>
                <Table rows={rows} cols={cols(s, seedOf, `${conf} ${d}`)} selected={r => r.id === s.userTeam} rowKey={r => r.id} />
              </Panel>
            ))}
            <div class="dim small">A number in brackets is the club's current playoff seed. Ties are broken by head-to-head result, division record, conference record, then point differential.</div>
          </div>
        );
      })}
    </div>
  );
}
