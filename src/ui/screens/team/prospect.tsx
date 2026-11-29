import type { Prospect } from '../../../engine/types';
import { act, go, toast, useGame } from '../../store';
import { Panel, Rt, Pill, KV, TeamLink, Table, Spark, view, type Col } from '../../kit';
import { fmtDate, fmtHt } from '../../../engine/util';
import { ACC_LABEL, toggleWatch, scheduleVisit, WATCH_MAX, VISIT_MAX } from '../../../engine/scouting';
import { Big, StatTable, SIM_COLS } from './common';
import { RatingsPanel, PersonalityPanel, ReportPanel } from './ratings';

const COMBINE: [keyof NonNullable<Prospect['combine']>, string, string][] = [['forty', '40-yard dash', 's'], ['bench', 'Bench press', ' reps'], ['vertical', 'Vertical jump', '"'], ['broad', 'Broad jump', '"'], ['cone', 'Three-cone drill', 's'], ['shuttle', '20-yard shuttle', 's']];
const MED_TEXT: Record<string, string> = { A: 'A — clean', B: 'B — minor concerns', C: 'C — some risk', D: 'D — significant risk', F: 'F — failed the physical' };

export function ProspectPage({ id }: { id: string }) {
  const s = useGame(); const pr = s.prospects[String(id)];
  if (!pr) { const pl = s.players[String(id)]; return <Panel><div class="row"><span>{pl ? `${pl.name} has been drafted and is now a player.` : 'No prospect was found with this id.'}</span>{pl && <button id="pr-goplayer" class="btn" onClick={() => go('player', { id: pl.id })}>Open his player page</button>}</div></Panel>; }
  const v = view(pr); const sc = s.scouting; const sv = sc.views[pr.id];
  const watched = sc.watch.includes(pr.id), visited = sc.visits.includes(pr.id), onBoard = sc.board.includes(pr.id), dnd = sc.dnd.includes(pr.id);
  const boardRank = sc.board.indexOf(pr.id) + 1; const hist = sv?.history ?? [];
  const extra = pr as Prospect & { hometown?: string; sources?: string[] };
  const watch = () => { const ok = act(st => toggleWatch(st, pr.id)); if (!ok) toast(`The watch list is full (${WATCH_MAX}). Remove someone first.`); };
  const visit = () => { const err = act(st => scheduleVisit(st, pr.id)); toast(err ?? `${pr.name} is coming in for a visit. Medical grade and personality are now on his page.`); };
  const board = () => act(st => { const b = st.scouting.board; const i = b.indexOf(pr.id); if (i >= 0) b.splice(i, 1); else { b.push(pr.id); st.scouting.dnd = st.scouting.dnd.filter(x => x !== pr.id); } });
  const toggleDnd = () => act(st => { const dl = st.scouting.dnd; const i = dl.indexOf(pr.id); if (i >= 0) dl.splice(i, 1); else { dl.push(pr.id); st.scouting.board = st.scouting.board.filter(x => x !== pr.id); } });
  const histCols: Col<{ date: string; ovr: number; pot: number; acc: number }>[] = [
    { key: 'date', label: 'Date', render: h => fmtDate(h.date, false) }, { key: 'ovr', label: 'Overall', align: 'r', render: h => <Rt v={h.ovr} /> },
    { key: 'pot', label: 'Potential', align: 'r', render: h => <Rt v={h.pot} /> }, { key: 'acc', label: 'Accuracy', render: h => ACC_LABEL(h.acc) },
  ];
  return (
    <div>
      <div class="team-head">
        <div>
          <h2>{pr.name}</h2>
          <div class="muted">{pr.pos} · {pr.school} · {pr.classYear} · Draft prospect {pr.drafted && <Pill kind="info">Drafted by {pr.drafted.team}, round {pr.drafted.round}, pick {pr.drafted.pick}</Pill>} {watched && <Pill kind="good">Watch list</Pill>} {visited && <Pill kind="good">Visited</Pill>} {onBoard && <Pill kind="info">My board #{boardRank}</Pill>} {dnd && <Pill kind="bad">Do not draft</Pill>}</div>
        </div>
        {!pr.drafted && <div class="row">
          <button id="pr-watch" class="btn" onClick={watch}>{watched ? 'Remove from Watch List' : `Add to Watch List (${sc.watch.length}/${WATCH_MAX})`}</button>
          <button id="pr-visit" class="btn" disabled={visited} onClick={visit}>{visited ? 'Visit completed' : `Schedule pre-draft visit (${sc.visits.length}/${VISIT_MAX} used)`}</button>
          <button id="pr-board" class="btn primary" onClick={board}>{onBoard ? 'Remove from My Board' : 'Add to My Board'}</button>
          <button id="pr-dnd" class={`btn ${dnd ? '' : 'danger'}`} onClick={toggleDnd}>{dnd ? 'Clear Do Not Draft' : 'Mark Do Not Draft'}</button>
        </div>}
        <div class="team-big">
          <Big label="Overall"><Rt v={v.ovr} /></Big><Big label="Scheme"><Rt v={v.schemeOvr} /></Big><Big label="Potential"><Rt v={v.pot} /></Big>
          <Big label="Consensus">{pr.consensusRank ? `#${pr.consensusRank}` : <span class="dim">-</span>}</Big><Big label="Media grade"><Rt v={pr.mediaGrade} /></Big>
        </div>
      </div>
      <div class="grid cols-3">
        <div class="stack">
          <Panel title="Biography">
            <KV rows={[
              ['School', pr.school], ['Conference', pr.conf || '-'], ['Class', pr.classYear || '-'], ['Age', Math.floor(pr.age)], ['Height / Weight', `${fmtHt(pr.ht)}${pr.wt ? `, ${pr.wt} lb` : ''}`],
              ...(extra.hometown ? [['Hometown', extra.hometown] as [string, string]] : []),
              ['Consensus rank', pr.consensusRank ? `#${pr.consensusRank} on the media big board` : 'Not ranked'], ['Media grade', <Rt v={pr.mediaGrade} />],
              ['Declared for the draft', pr.declared === false ? 'Not yet' : 'Yes'], ['Scouting accuracy', ACC_LABEL(v.acc)],
            ]} />
            {pr.notes && <div class="small dim" style={{ marginTop: '6px' }}>{pr.notes}</div>}
          </Panel>
          <Panel title="Medical and Character">
            {visited ? <KV rows={[
              ['Medical grade', sv?.medicalGrade ? <span class={sv.medicalGrade <= 'B' ? 'good' : sv.medicalGrade === 'C' ? 'warn' : 'bad'}>{MED_TEXT[sv.medicalGrade] ?? sv.medicalGrade}</span> : '-'],
              ['Character', sv?.characterFlag ? <span class="bad">Flagged: concerns came up in the interview</span> : <span class="good">No concerns</span>],
            ]} /> : <div class="muted">Unknown until he comes in for a pre-draft visit. The team doctor grades his medical and the interview sharpens the personality read. Visits open on April 1.</div>}
          </Panel>
          <Panel title="Combine Results">
            {pr.combine?.done ? <KV rows={COMBINE.filter(([k]) => pr.combine![k] != null).map(([k, l, u]) => [l, `${pr.combine![k]}${u}`] as [string, string])} /> : <div class="muted">He has not worked out at the combine yet.</div>}
          </Panel>
        </div>
        <div class="stack">
          <RatingsPanel x={pr} idp="pr" />
          <PersonalityPanel x={pr} />
        </div>
        <div class="stack">
          <ReportPanel x={pr} />
          <Panel title="College Statistics" flush>
            <StatTable first="Season" cols={[...SIM_COLS.filter(c => !['g', 'gs', 'snaps'].includes(c[0])), ['g', 'G']]} empty="No college statistics on file." rows={(pr.collegeStats ?? []).map(c => ({ label: String(c.season), line: c.line }))} />
          </Panel>
          <Panel title="Scouting History" flush>
            <Table rows={hist.slice().reverse()} cols={histCols} plain empty="No snapshots yet. Put him on the watch list or your board to track him every month." />
            {hist.length >= 2 && <div style={{ padding: '6px 10px' }}><Spark values={hist.map(h => h.ovr)} /></div>}
          </Panel>
          {pr.drafted && <Panel title="Draft"><div>Selected by <TeamLink id={pr.drafted.team} full /> in round {pr.drafted.round}, pick {pr.drafted.pick}.</div></Panel>}
        </div>
      </div>
    </div>
  );
}
