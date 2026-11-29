// The GM's career and the club's history.
import { useGame } from '../../store';
import { Panel, Table, KV, Rt, Bar, Pill, TeamLink, type Col } from '../../kit';
import { jobSecurity, jobSecurityLabel } from '../../../engine/owner';
import { recordStr } from '../../../engine/standings';
import { pct3, playoffText } from './util';

interface CareerRow { season: number; team: string; w: number; l: number; t: number; playoff: string | null; ownerGrade?: string; fired?: boolean; live?: boolean }
const gradeKind = (g?: string) => (g === 'A' || g === 'B' ? 'good' : g === 'C' ? 'warn' : g ? 'bad' : undefined);
const wpct = (r: { w: number; l: number; t: number }) => (r.w + r.l + r.t ? (r.w + r.t / 2) / (r.w + r.l + r.t) : 0);

export function GmHistory() {
  const s = useGame(); const gm = s.gmProfile; const t = s.teams[s.userTeam]; const sec = jobSecurity(s);
  const rows: CareerRow[] = gm.history.map(h => ({ ...h }));
  if (!rows.some(r => r.season === s.season) && !gm.fired) rows.push({ season: s.season, team: s.userTeam, w: t.record.w, l: t.record.l, t: t.record.t, playoff: null, live: true });
  const total = rows.reduce((a, h) => ({ w: a.w + h.w, l: a.l + h.l, t: a.t + h.t }), { w: 0, l: 0, t: 0 });
  const done = gm.history; const playoffs = done.filter(h => h.playoff).length; const titles = done.filter(h => h.playoff === 'Champion').length;
  const owner = s.settings.role === 'OWNER_GM';
  const cols: Col<CareerRow>[] = [
    { key: 'season', label: 'Season', sort: r => r.season, render: r => r.season },
    { key: 'team', label: 'Club', render: r => <TeamLink id={r.team} full /> },
    { key: 'w', label: 'W', align: 'r', sort: r => r.w, render: r => r.w }, { key: 'l', label: 'L', align: 'r', sort: r => r.l, render: r => r.l }, { key: 't', label: 'T', align: 'r', render: r => r.t },
    { key: 'pct', label: 'Pct', align: 'r', sort: wpct, render: r => pct3(wpct(r)) },
    { key: 'po', label: 'Playoffs', render: r => (r.live ? <span class="dim">Season in progress</span> : r.playoff === 'Champion' ? <span class="good bold">Won the Super Bowl</span> : r.playoff ? `Reached: ${r.playoff}` : <span class="dim">Missed the playoffs</span>) },
    { key: 'grade', label: 'Owner grade', align: 'c', render: r => (r.ownerGrade ? <Pill kind={gradeKind(r.ownerGrade)}>{r.ownerGrade}</Pill> : <span class="dim">-</span>) },
    { key: 'note', label: 'Note', render: r => (r.fired ? <span class="bad">Dismissed after the season</span> : '') },
  ];
  const club = s.history.filter(h => h.team === s.userTeam);
  type H = typeof club[number];
  const ccols: Col<H>[] = [
    { key: 'season', label: 'Season', sort: r => r.season, render: r => r.season },
    { key: 'w', label: 'W', align: 'r', sort: r => r.w, render: r => r.w }, { key: 'l', label: 'L', align: 'r', sort: r => r.l, render: r => r.l }, { key: 't', label: 'T', align: 'r', render: r => r.t },
    { key: 'pct', label: 'Pct', align: 'r', sort: wpct, render: r => pct3(wpct(r)) },
    { key: 'po', label: 'Playoff result', render: r => (r.champion ? <span class="good bold">Won the Super Bowl</span> : r.playoff ? playoffText(r.playoff) : <span class="dim">Missed the playoffs</span>) },
    { key: 'ch', label: 'Champion', align: 'c', sort: r => (r.champion ? 1 : 0), render: r => (r.champion ? <Pill kind="good">Champion</Pill> : <span class="dim">-</span>) },
    { key: 'gm', label: 'Under you', align: 'c', render: r => (gm.history.some(h => h.season === r.season && h.team === r.team) ? 'Yes' : <span class="dim">-</span>) },
  ];
  const ctot = club.reduce((a, h) => ({ w: a.w + h.w, l: a.l + h.l, t: a.t + h.t }), { w: 0, l: 0, t: 0 });
  return (
    <div class="grid cols-3">
      <div class="stack">
        <Panel title={gm.name}>
          <KV rows={[
            ['Age', gm.age], ['Background', gm.background],
            ['Position', owner ? 'Owner and general manager' : 'General manager'],
            ['Club', <TeamLink id={s.userTeam} full />], ['Hired', gm.hired],
            ['Contract', owner ? 'Not applicable' : `${gm.contractYears} year${gm.contractYears === 1 ? '' : 's'} left, $${gm.salary.toFixed(1)}M a year`],
            ['Reputation', <><Rt v={gm.reputation} /> <span class="dim small">of 99</span><div style={{ marginTop: '3px' }}><Bar v={gm.reputation} /></div></>],
            ['Job security', owner ? 'You own the club' : <><b>{jobSecurityLabel(sec)}</b> <span class="dim small">({sec} of 100)</span><div style={{ marginTop: '3px' }}><Bar v={sec} max={100} /></div></>],
          ]} />
        </Panel>
        <Panel title="Career totals">
          <KV rows={[
            ['Record', `${recordStr(total)} (${pct3(wpct(total))})`],
            ['Seasons', `${done.length} completed${rows.length > done.length ? ', 1 in progress' : ''}`],
            ['Playoff appearances', playoffs], ['Championships', titles],
            ['Owner grades', done.some(h => h.ownerGrade) ? <span class="row tight">{done.filter(h => h.ownerGrade).map(h => <Pill kind={gradeKind(h.ownerGrade)}>{h.season}: {h.ownerGrade}</Pill>)}</span> : <span class="dim">The first review comes after the season</span>],
          ]} />
        </Panel>
      </div>
      <div class="stack col-span-2">
        <Panel title="Season by season" flush><Table rows={rows} cols={cols} initialSort="season" rowKey={r => `${r.season}`} empty="No seasons yet." /></Panel>
        <Panel title={`${t.name}: club history`} flush right={<span class="muted small">{recordStr(ctot)} over {club.length} seasons</span>}>
          <Table rows={club} cols={ccols} initialSort="season" rowKey={r => `${r.season}`} empty="No club history on file." />
        </Panel>
      </div>
    </div>
  );
}
