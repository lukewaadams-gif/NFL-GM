import { useGame, go } from '../../store';
import { Panel, KV, Money, Pill, TeamLink, Table, type Col } from '../../kit';
import type { Coach, CoachTendencies } from '../../../engine/types';
import { coachOverall, gradeColor } from '../../../engine/people';
import { COACH_LABEL, coachDemand } from '../../../engine/staffing';
import { SCHEME, DEFAULT_TEND } from '../../../engine/schemes';
import { Grade, Track, Note } from './common';
import { ratingsOf, schemeName } from './personnel';

const TEND: { key: keyof CoachTendencies; label: string; side: 'off' | 'def'; why: string }[] = [
  { key: 'passRate', label: 'Pass rate', side: 'off', why: 'Share of plays that are passes in neutral situations' },
  { key: 'deepRate', label: 'Deep passes', side: 'off', why: 'Share of passes thrown 20 or more yards downfield' },
  { key: 'playAction', label: 'Play-action', side: 'off', why: 'Share of passes with a run fake' },
  { key: 'motion', label: 'Pre-snap motion', side: 'off', why: 'Share of plays with a player in motion before the snap' },
  { key: 'shotgun', label: 'Shotgun', side: 'off', why: 'Share of snaps with the quarterback in the shotgun' },
  { key: 'noHuddle', label: 'No-huddle', side: 'off', why: 'Share of plays run without a huddle' },
  { key: 'screen', label: 'Screens', side: 'off', why: 'Share of passes that are screens' },
  { key: 'fourthDown', label: 'Fourth-down aggression', side: 'off', why: 'How often he goes for it when the numbers say to' },
  { key: 'blitz', label: 'Blitz rate', side: 'def', why: 'Share of pass plays with five or more rushers' },
  { key: 'lightBox', label: 'Light boxes', side: 'def', why: 'Share of snaps with six or fewer defenders near the line' },
];
const hot = (v: number) => (v >= 75 ? 'On the hot seat' : v >= 50 ? 'Under pressure' : v >= 25 ? 'Some pressure' : 'Safe');
const List = ({ items }: { items?: string[] }) => (items && items.length ? <ul class="office-list">{items.map(x => <li>{x}</li>)}</ul> : <div class="dim">Nothing on file.</div>);

export function CoachProfile({ id }: { id: string }) {
  const s = useGame(); const c = s.coaches[String(id)] as Coach | undefined;
  if (!c) return <Panel title="Coach"><div class="dim">This coach is no longer in the league's records. He may have been promoted to head coach under a new entry; use the search box to find him.</div></Panel>;
  const x = c as Coach & { mentors?: string[]; tendencyNotes?: string[]; accomplishments?: string[]; playCallerNote?: string; hcSide?: string };
  const t = c.team ? s.teams[c.team] : null; const mine = c.team === s.userTeam;
  const sch = SCHEME[c.scheme]; const ovr = coachOverall(c);
  const side = c.role === 'OC' ? 'off' : c.role === 'DC' ? 'def' : c.role === 'HC' ? null : 'st';
  const tend = TEND.filter(d => c.tend[d.key] != null && (side == null || side === d.side || d.key === 'fourthDown'));
  const pc = c.playCaller;
  const calls = x.playCallerNote ?? (c.role === 'HC' ? (pc === 'offense' ? 'Calls the offensive plays himself' : pc === 'defense' ? 'Calls the defense himself' : 'Leaves play-calling to his coordinators') : pc === 'no' || pc === 'none' ? 'Does not call plays; the head coach does' : c.role === 'STC' ? 'Runs the special teams units' : `Calls the ${c.role === 'OC' ? 'offensive' : 'defensive'} plays`);
  const ask = !c.team ? coachDemand(s, c) : null;
  const rec = c.record; const games = rec ? rec.w + rec.l + rec.t : 0;
  const prevCols: Col<NonNullable<Coach['previous']>[number]>[] = [
    { key: 'years', label: 'Years', render: p => p.years }, { key: 'team', label: 'Team', render: p => p.team }, { key: 'role', label: 'Role', render: p => <span class="office-wrap">{p.role}</span> },
  ];
  return (
    <div class="stack">
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ fontSize: '28px' }}>{c.name}</h2>
          <div class="muted">{COACH_LABEL[c.role]} · {t ? <TeamLink id={t.id} full /> : 'Available'} · age {c.age}{c.since && t ? ` · in the job since ${c.since}` : ''}{!c.real && <span class="dim"> · fictional candidate</span>}</div>
        </div>
        <div class="row">
          <span class="muted">Overall</span><span class="office-bigstat" style={{ color: gradeColor(ovr) }}><Grade v={ovr} /></span>
          <button id="coach-open-personnel" class="btn" onClick={() => go('personnel', mine ? {} : { tab: 'available', job: c.role })}>{mine ? 'Manage on the Personnel page' : !c.team || (c.role !== 'HC' && c.team !== s.userTeam) ? 'Open hiring on the Personnel page' : 'Open the Personnel page'}</button>
        </div>
      </div>
      <div class="grid cols-3">
        <Panel title="Profile">
          <KV rows={[
            ['Role', COACH_LABEL[c.role]],
            ['Team', t ? <TeamLink id={t.id} full /> : <Pill kind="info">Available for hire</Pill>],
            ['Age', c.age],
            ['Scheme', schemeName(c)],
            ...(sch ? [['System family', <span>{sch.name}{sch.front ? <span class="dim"> · {sch.front} front</span> : null}</span>] as [any, any]] : []),
            ['Play-calling', <span class="office-wrap">{calls.charAt(0).toUpperCase() + calls.slice(1)}</span>],
            ['Contract', c.team ? <span><Money v={c.contract.salary} d={2} /> a year, {c.contract.years} year{c.contract.years === 1 ? '' : 's'} left</span> : ask ? <span>Asking <Money v={ask.salary} d={2} /> a year for {ask.years} years</span> : '-'],
            ...(c.role === 'HC' ? [['Head-coaching record', rec && games ? <span class="num">{rec.w}-{rec.l}{rec.t ? `-${rec.t}` : ''} <span class="dim">({(100 * (rec.w + rec.t / 2) / games).toFixed(1)}%)</span>{rec.pw + rec.pl > 0 && <span class="dim"> · playoffs {rec.pw}-{rec.pl}</span>}</span> : <span class="dim">No games as a head coach</span>] as [any, any]] : []),
            ...(c.role === 'HC' && c.team ? [['Hot seat', <div class="row tight"><div class="grow"><Track v={c.hotSeat ?? 0} max={100} color={(c.hotSeat ?? 0) >= 50 ? 'var(--bad)' : (c.hotSeat ?? 0) >= 25 ? 'var(--warn)' : 'var(--good)'} /></div><span>{hot(c.hotSeat ?? 0)} <span class="dim num">{c.hotSeat ?? 0}</span></span></div>] as [any, any]] : []),
          ]} />
          {sch && <Note><b>{sch.name}.</b> {sch.blurb}</Note>}
          {c.bio && <Note>{c.bio}</Note>}
        </Panel>

        <Panel title="Ratings">
          <div class="office-meter">
            {[...ratingsOf(c), { key: 'reputation', label: 'Reputation' }, { key: 'ego', label: 'Ego' }].filter(r => c.ratings[r.key] != null).flatMap(r => [
              <span class="lbl">{r.label}</span>,
              <Track v={c.ratings[r.key]} color={r.key === 'ego' ? 'var(--fg3)' : gradeColor(c.ratings[r.key])} />,
              <span class="val">{r.key === 'ego' ? <span class="muted">{c.ratings.ego >= 75 ? 'Very large' : c.ratings.ego >= 60 ? 'Large' : c.ratings.ego >= 45 ? 'Normal' : 'Modest'}</span> : <Grade v={c.ratings[r.key]} />}</span>,
            ])}
          </div>
          <Note>Grades run Poor, Fair, OK, Average, Good, Excellent, Outstanding, Legendary. Reputation drives what he can ask for; a large ego makes vetoes and disagreements cost more.</Note>
          {c.reputationText && <div class="speech small" style={{ marginTop: '8px' }}>{c.reputationText}</div>}
        </Panel>

        <Panel title="Measured Tendencies" right={<span class="small dim">white line = league average</span>}>
          {tend.length ? <div class="office-meter">
            {tend.flatMap(d => { const v = c.tend[d.key] as number; const avg = DEFAULT_TEND[d.key]; const diff = v - avg;
              return [<span class="lbl" title={d.why}>{d.label}</span>, <Track v={v} max={d.key === 'passRate' || d.key === 'shotgun' || d.key === 'motion' || d.key === 'fourthDown' || d.key === 'lightBox' ? 1 : 0.6} mark={avg} color={d.side === 'def' ? 'var(--warn)' : 'var(--info)'} />,
                <span class="val num" title={`League average ${(avg * 100).toFixed(0)}%`}>{(v * 100).toFixed(0)}% <span class={`small ${Math.abs(diff) < 0.03 ? 'dim' : 'info'}`}>{diff >= 0 ? '+' : ''}{(diff * 100).toFixed(0)}</span></span>]; })}
          </div> : <div class="dim">{c.role === 'STC' ? 'Special teams coordinators have no offensive or defensive tendencies.' : 'No tendencies on file: he has not called plays in the league.'}</div>}
          <Note>These feed the game simulation when he calls the plays. The small number is the gap to the league average in percentage points.</Note>
        </Panel>
      </div>

      <div class="grid cols-3">
        <Panel title="Strengths"><List items={c.strengths} /></Panel>
        <Panel title="Weaknesses"><List items={c.weaknesses} /></Panel>
        <Panel title="Mentors and Coaching Tree"><List items={x.mentors} /></Panel>
      </div>
      <div class="grid cols-3">
        <Panel title="Tendency Notes"><List items={x.tendencyNotes} /></Panel>
        <Panel title="Accomplishments"><List items={x.accomplishments} /></Panel>
        <Panel title="Previous Jobs" flush><Table rows={(c.previous ?? []).slice().reverse()} cols={prevCols} plain maxHeight={320} empty="No previous jobs on file." /></Panel>
      </div>
    </div>
  );
}
