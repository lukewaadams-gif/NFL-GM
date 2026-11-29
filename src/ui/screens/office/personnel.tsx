import { useMemo, useState } from 'preact/hooks';
import { useGame, act, toast } from '../../store';
import { Panel, Money, Pill, CoachLink, TeamLink, Table, Select, Stepper, Modal, type Col } from '../../kit';
import type { Coach, CoachRole, Staff, StaffRole } from '../../../engine/types';
import { coachOverall, staffOverall, STAFF_LABEL, STAFF_RATINGS, SCOUT_PREF_LABEL } from '../../../engine/people';
import { COACH_LABEL, COACH_SLOT, STAFF_SLOT, coachDemand, staffDemand, coachCandidates, fireCoach, fireStaff, offerJob, answerProposal, hcRelation, staffOffers, type StaffOffer } from '../../../engine/staffing';
import { SCHEME } from '../../../engine/schemes';
import { fmtMoney, fmtDate } from '../../../engine/util';
import { OfficeNav, Note, Grade, Track, ConfirmButton, Seg, version } from './common';

export const COACH_RATINGS: Record<'HC' | 'COORD', { key: string; label: string }[]> = {
  HC: [{ key: 'leadership', label: 'Leadership' }, { key: 'gameMgmt', label: 'Game Management' }, { key: 'offense', label: 'Offense' }, { key: 'defense', label: 'Defense' }, { key: 'development', label: 'Player Development' }, { key: 'discipline', label: 'Discipline' }],
  COORD: [{ key: 'scheme', label: 'Scheme' }, { key: 'playCalling', label: 'Play Calling' }, { key: 'development', label: 'Player Development' }, { key: 'adaptability', label: 'Adaptability' }],
};
export const ratingsOf = (c: Coach) => COACH_RATINGS[c.role === 'HC' ? 'HC' : 'COORD'];
export const schemeName = (c: Coach) => (c.role === 'STC' ? 'Special teams' : c.schemeLabel ?? SCHEME[c.scheme]?.name ?? '-');
const COACH_ROLES: CoachRole[] = ['HC', 'OC', 'DC', 'STC'];
const STAFF_ROLES: StaffRole[] = ['SCOUT', 'TRAINER', 'STRENGTH', 'DOCTOR'];
type Job = CoachRole | StaffRole;
const isCoachJob = (j: Job): j is CoachRole => (COACH_ROLES as string[]).includes(j);
const JOB_LABEL = (j: Job) => (isCoachJob(j) ? COACH_LABEL[j] : STAFF_LABEL[j]);
const relLabel = (v: number) => (v >= 80 ? 'Excellent' : v >= 62 ? 'Good' : v >= 45 ? 'Working' : v >= 28 ? 'Strained' : 'Broken');
const WHAT: Record<StaffRole, string> = { SCOUT: 'Sets how accurate your player and prospect ratings are, by league and conference.', TRAINER: 'Shortens injury recovery by body part and keeps players fresh.', STRENGTH: 'Prevents injuries by body part and develops speed and strength.', DOCTOR: 'Diagnoses injuries correctly, flags draft medical risks and handles surgery.' };

function Chips({ list, ratings }: { list: { key: string; label: string }[]; ratings: Record<string, number> }) {
  return <div class="office-chips">{list.map(r => <span><span class="k">{r.label}</span><Grade v={ratings[r.key]} /></span>)}</div>;
}

function OfferModal({ person, job, onClose }: { person: Coach | Staff; job: Job; onClose: () => void }) {
  const s = useGame(); const t = s.teams[s.userTeam];
  const coach = isCoachJob(job); const c = person as Coach;
  const dem = coach ? coachDemand(s, c) : staffDemand(person as Staff);
  const [salary, setSalary] = useState(dem.salary); const [years, setYears] = useState(dem.years);
  const holderId = coach ? t[COACH_SLOT[job as CoachRole]] : t[STAFF_SLOT[job as StaffRole]];
  const holder = holderId ? (coach ? s.coaches[holderId] : s.staff[holderId]) : null;
  const blocked = job === 'HC' && !!t.hc ? `You already have a head coach. Fire ${s.coaches[t.hc!]?.name ?? 'him'} before offering the job to someone else.` : null;
  const submit = () => { const r = act(st => offerJob(st, person.id, salary, years)); if (!r.ok) toast(r.reason ?? 'The offer could not be made.'); else { toast(`Offer sent to ${person.name}. He will answer within three days.`); onClose(); } };
  const big = coach && job === 'HC';
  return (
    <Modal title={`Offer: ${JOB_LABEL(job)}`} onClose={onClose}>
      <div class="row" style={{ marginBottom: '8px' }}><b class="big">{person.name}</b><span class="muted">age {person.age}{person.team ? <>, currently with <TeamLink id={person.team} full /></> : ', available'}</span></div>
      <Chips list={coach ? ratingsOf(c) : STAFF_RATINGS[job as StaffRole]} ratings={person.ratings} />
      <p class="muted">He is asking for about <b>{fmtMoney(dem.salary, 2)}</b> a year for {dem.years} year{dem.years > 1 ? 's' : ''}. Good clubs with patient owners can pay a little less; a shorter contract than he wants costs a little more. He answers in one to three days{big ? ' and other clubs with a vacancy may be bidding' : ''}.</p>
      <div class="office-form">
        <label for="job-offer-salary">Salary per year</label>
        <Stepper id="job-offer-salary" value={salary} onChange={setSalary} steps={big ? [1, 0.25] : [0.25, 0.05]} min={0.05} max={30} />
        <label for="job-offer-years">Contract length</label>
        <Select id="job-offer-years" value={years} onChange={setYears} options={[1, 2, 3, 4, 5, 6].map(y => ({ value: y, label: `${y} year${y > 1 ? 's' : ''}` }))} />
      </div>
      <div style={{ margin: '10px 0' }}>
        <Note>Total commitment: {fmtMoney(salary * years, 2)}. Staff pay comes out of the owner's pocket, not the salary cap; the staff budget is {fmtMoney(t.finance.staffBudget)} a year.</Note>
        {blocked && <div class="bad">{blocked}</div>}
        {!blocked && holder && <Note><span class="warn">{holder.name} holds this job now and will be let go if {person.name} accepts.</span></Note>}
        {!blocked && coach && job !== 'HC' && t.hc && s.settings.role !== 'OWNER_GM' && <Note>Coordinators are normally chosen by the head coach. You may hire over his head, but he may not like it.</Note>}
        {person.team && job === 'HC' && <Note>He is a coordinator elsewhere and can only leave for a head-coaching job.</Note>}
      </div>
      <div class="row" style={{ justifyContent: 'flex-end' }}>
        <button id="job-offer-cancel" class="btn" onClick={onClose}>Cancel</button>
        <button id="job-offer-submit" class="btn primary" disabled={!!blocked} onClick={submit}>Submit offer</button>
      </div>
    </Modal>
  );
}

function YourStaff() {
  const s = useGame(); const t = s.teams[s.userTeam];
  const hc = s.coaches[t.hc ?? '']; const rel = hcRelation(s);
  const coachRows = COACH_ROLES.map(role => ({ role, c: s.coaches[t[COACH_SLOT[role]] ?? ''] as Coach | undefined }));
  const staffRows = STAFF_ROLES.map(role => ({ role, st: s.staff[t[STAFF_SLOT[role]] ?? ''] as Staff | undefined }));
  const proposals = (['OC', 'DC', 'STC'] as CoachRole[]).map(role => ({ role, c: s.coaches[String(s.flags[`proposal_${role}`] ?? '')] })).filter(x => x.c);
  const buyout = (c: Coach) => c.contract.salary * Math.max(0, c.contract.years - 1) * 0.5;
  const coachCols: Col<typeof coachRows[number]>[] = [
    { key: 'job', label: 'Job', render: r => COACH_LABEL[r.role] },
    { key: 'name', label: 'Name', render: r => r.c ? <CoachLink id={r.c.id} /> : <span class="warn">Vacant{s.flags[`proposal_${r.role}`] ? ': see the proposal below' : r.role === 'HC' ? ': hire one under Available' : ''}</span> },
    { key: 'age', label: 'Age', align: 'r', render: r => r.c?.age ?? '' },
    { key: 'ovr', label: 'Overall', render: r => r.c ? <Grade v={coachOverall(r.c)} /> : null },
    { key: 'scheme', label: 'Scheme', render: r => r.c ? <span class="office-wrap office-scheme" title={SCHEME[r.c.scheme]?.blurb}>{schemeName(r.c)}{r.c.role === 'HC' && r.c.playCaller && r.c.playCaller !== 'none' && r.c.playCaller !== 'no' ? <span class="dim small"> · calls the {r.c.playCaller === 'yes' ? 'plays' : r.c.playCaller}</span> : null}</span> : null },
    { key: 'ratings', label: 'Ratings', width: '36%', render: r => r.c ? <Chips list={ratingsOf(r.c)} ratings={r.c.ratings} /> : null },
    { key: 'rep', label: 'Reputation', render: r => r.c ? <Grade v={r.c.ratings.reputation} /> : null },
    { key: 'sal', label: 'Salary', align: 'r', render: r => r.c ? <Money v={r.c.contract.salary} d={2} /> : null },
    { key: 'yrs', label: 'Years left', align: 'r', render: r => r.c ? <span class={r.c.contract.years <= 1 ? 'warn' : ''}>{r.c.contract.years}</span> : null },
    { key: 'act', label: '', align: 'r', render: r => r.c ? <ConfirmButton id={`fire-${r.role}`} danger label="Fire" title={`Fire ${COACH_LABEL[r.role].toLowerCase()} ${r.c.name}`} confirm={`Confirm: fire ${r.c.name}${buyout(r.c) ? ` (buyout ${fmtMoney(buyout(r.c), 2)})` : ''}`} onConfirm={() => { act(st => fireCoach(st, st.userTeam, r.role)); toast(`${r.c!.name} has been fired.`); }} /> : null },
  ];
  const staffCols: Col<typeof staffRows[number]>[] = [
    { key: 'job', label: 'Job', render: r => <span title={WHAT[r.role]}>{STAFF_LABEL[r.role]}</span> },
    { key: 'name', label: 'Name', render: r => r.st ? r.st.name : <span class="warn">Vacant{s.settings.auto.staffHiring === 'staff' ? ': your staff will fill it' : ': hire one under Available'}</span> },
    { key: 'age', label: 'Age', align: 'r', render: r => r.st?.age ?? '' },
    { key: 'exp', label: 'Experience', align: 'r', render: r => r.st ? `${r.st.exp} yr` : '' },
    { key: 'ovr', label: 'Overall', render: r => r.st ? <Grade v={staffOverall(r.st)} /> : null },
    { key: 'ratings', label: 'Ratings', render: r => r.st ? <Chips list={STAFF_RATINGS[r.role]} ratings={r.st.ratings} /> : null },
    { key: 'pref', label: 'Leaning', render: r => r.st && r.role === 'SCOUT' ? SCOUT_PREF_LABEL(r.st.pref) : <span class="dim">-</span> },
    { key: 'sal', label: 'Salary', align: 'r', render: r => r.st ? <Money v={r.st.contract.salary} d={2} /> : null },
    { key: 'yrs', label: 'Years left', align: 'r', render: r => r.st ? <span class={r.st.contract.years <= 1 ? 'warn' : ''}>{r.st.contract.years}</span> : null },
    { key: 'act', label: '', align: 'r', render: r => r.st ? <ConfirmButton id={`fire-${r.role}`} danger label="Fire" title={`Fire ${STAFF_LABEL[r.role].toLowerCase()} ${r.st.name}`} confirm={`Confirm: fire ${r.st.name}`} onConfirm={() => { act(st => fireStaff(st, r.role)); toast(`${r.st!.name} has been let go.`); }} /> : null },
  ];
  return (
    <div class="stack">
      {proposals.map(({ role, c }) => { const d = coachDemand(s, c); return (
        <Panel title={`Proposal From the Head Coach: ${COACH_LABEL[role]}`} right={<Pill kind="warn">Needs your answer</Pill>}>
          <div class="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div class="grow">
              <div class="row"><b class="big"><CoachLink id={c.id} /></b><span class="muted">age {c.age} · {schemeName(c)} · overall <Grade v={coachOverall(c)} /> · reputation <Grade v={c.ratings.reputation} /></span></div>
              <div style={{ margin: '5px 0' }}><Chips list={ratingsOf(c)} ratings={c.ratings} /></div>
              <div class="muted">He would cost <Money v={d.salary} d={2} /> a year for {d.years} years.</div>
            </div>
            <div class="row">
              <button id={`proposal-approve-${role}`} class="btn primary" onClick={() => { act(st => answerProposal(st, role, true)); toast(`${c.name} hired as ${COACH_LABEL[role].toLowerCase()}.`); }}>Approve hire</button>
              <ConfirmButton id={`proposal-veto-${role}`} danger label="Veto" confirm={`Confirm: veto ${c.name}`} onConfirm={() => { act(st => answerProposal(st, role, false)); toast(`You vetoed ${c.name}. ${hc?.name ?? 'The head coach'} will name someone else.`); }} />
            </div>
          </div>
          <Note>{hc?.name ?? 'The head coach'} picks his own coordinators and asks you to sign off. If you veto, he proposes his next choice, and your relationship with him takes a hit{(hc?.ratings.ego ?? 55) > 65 ? ' (he has a large ego, so a bigger one)' : ''}.</Note>
        </Panel>); })}
      <Panel title="Coaches" flush right={hc ? <span class="row small"><span class="muted">Your relationship with {hc.name}:</span><span style={{ width: '110px' }}><Track v={rel} max={100} color={rel >= 62 ? 'var(--good)' : rel >= 45 ? 'var(--warn)' : 'var(--bad)'} /></span><b id="hc-relation">{relLabel(rel)}</b><span class="dim num">{rel}</span></span> : <Pill kind="bad">No head coach</Pill>}>
        <Table rows={coachRows} cols={coachCols} rowKey={r => r.role} />
        <div style={{ padding: '6px 10px' }}>
          <Note>These four are the coaches in the game. The offense and defense run the scheme of whoever calls the plays, and players are rated for how well they fit it (the SCH number).</Note>
          <Note>Firing a coach: the owner pays a buyout of half the salary for the years left after this one, charged to this year's staff costs. The head coach chooses the coordinators; if you fire one, he proposes a replacement and you approve or veto. Vetoes strain the relationship shown above.{!t.hc ? ' With no head coach the club has nobody to propose coordinators: hire one first.' : ''}</Note>
        </div>
      </Panel>
      <Panel title="Support Staff" flush>
        <Table rows={staffRows} cols={staffCols} rowKey={r => r.role} />
        <div style={{ padding: '6px 10px' }}><Note>Scout: {WHAT.SCOUT} Trainer: {WHAT.TRAINER} Strength coach: {WHAT.STRENGTH} Doctor: {WHAT.DOCTOR} Support staff leave without a buyout.</Note></div>
      </Panel>
    </div>
  );
}

function Available({ job, setJob }: { job: Job; setJob: (j: Job) => void }) {
  const s = useGame(); const t = s.teams[s.userTeam];
  const [offer, setOffer] = useState<Coach | Staff | null>(null);
  const pendingIds = new Set(staffOffers(s).filter(o => o.team === s.userTeam && o.status === 'pending').map(o => o.personId));
  const coaches = useMemo(() => (isCoachJob(job) ? coachCandidates(s, job).map(c => ({ c, d: coachDemand(s, c), ovr: coachOverall(c) })) : []), [job, version()]);
  const staff = useMemo(() => (!isCoachJob(job) ? Object.values(s.staff).filter(x => !x.team && x.role === job).map(st => ({ st, d: staffDemand(st), ovr: staffOverall(st) })) : []), [job, version()]);
  const offerBtn = (p: Coach | Staff) => pendingIds.has(p.id) ? <Pill kind="info">Offer pending</Pill> : <button id={`offer-${p.id}`} class="btn sm" onClick={() => setOffer(p)}>Make offer</button>;
  const holderId = isCoachJob(job) ? t[COACH_SLOT[job]] : t[STAFF_SLOT[job]];
  const holder = holderId ? (isCoachJob(job) ? s.coaches[holderId]?.name : s.staff[holderId]?.name) : null;
  const cCols: Col<typeof coaches[number]>[] = [
    { key: 'name', label: 'Name', sort: r => r.c.name, render: r => <span><CoachLink id={r.c.id} />{!r.c.real && <span class="dim small" title="Fictional candidate"> *</span>}</span> },
    { key: 'now', label: 'Now', render: r => r.c.team ? <span><TeamLink id={r.c.team} /> <span class="dim small">{COACH_LABEL[r.c.role]}</span></span> : <span class="dim">Available</span> },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.c.age, render: r => r.c.age },
    { key: 'ovr', label: 'Overall', sort: r => r.ovr, render: r => <Grade v={r.ovr} /> },
    { key: 'scheme', label: 'Scheme', sort: r => schemeName(r.c), render: r => <span title={SCHEME[r.c.scheme]?.blurb}>{SCHEME[r.c.scheme]?.name ?? schemeName(r.c)}</span> },
    ...ratingsOf({ role: job === 'HC' ? 'HC' : 'OC' } as Coach).map(rt => ({ key: rt.key, label: rt.label, sort: (r: typeof coaches[number]) => r.c.ratings[rt.key] ?? -1, render: (r: typeof coaches[number]) => r.c.ratings[rt.key] != null ? <Grade v={r.c.ratings[rt.key]} /> : r.c.role !== 'HC' && job === 'HC' ? <span class="dim small" title="A coordinator: unproven as a head coach">{rt.key === 'offense' || rt.key === 'defense' ? (((rt.key === 'offense') === (r.c.role === 'OC')) ? <Grade v={r.c.ratings.scheme} /> : 'Unknown') : 'Unknown'}</span> : <span class="dim">-</span> } as Col<typeof coaches[number]>)),
    { key: 'rep', label: 'Reputation', sort: r => r.c.ratings.reputation ?? 0, render: r => <Grade v={r.c.ratings.reputation} /> },
    { key: 'ask', label: 'Asking', align: 'r', sort: r => r.d.salary, render: r => <span><Money v={r.d.salary} d={2} /> <span class="dim small">× {r.d.years} yr</span></span> },
    { key: 'act', label: '', align: 'r', render: r => offerBtn(r.c) },
  ];
  const sCols: Col<typeof staff[number]>[] = [
    { key: 'name', label: 'Name', sort: r => r.st.name, render: r => r.st.name },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.st.age, render: r => r.st.age },
    { key: 'exp', label: 'Experience', align: 'r', sort: r => r.st.exp, render: r => `${r.st.exp} yr` },
    { key: 'ovr', label: 'Overall', sort: r => r.ovr, render: r => <Grade v={r.ovr} /> },
    ...(!isCoachJob(job) ? STAFF_RATINGS[job] : []).map(rt => ({ key: rt.key, label: rt.label, sort: (r: typeof staff[number]) => r.st.ratings[rt.key] ?? 0, render: (r: typeof staff[number]) => <Grade v={r.st.ratings[rt.key]} /> } as Col<typeof staff[number]>)),
    ...(job === 'SCOUT' ? [{ key: 'pref', label: 'Leaning', title: 'Whether his reports lean on athletic tools or on college production', sort: (r: typeof staff[number]) => r.st.pref ?? 0, render: (r: typeof staff[number]) => SCOUT_PREF_LABEL(r.st.pref) } as Col<typeof staff[number]>] : []),
    { key: 'ask', label: 'Asking', align: 'r', sort: r => r.d.salary, render: r => <span><Money v={r.d.salary} d={2} /> <span class="dim small">× {r.d.years} yr</span></span> },
    { key: 'act', label: '', align: 'r', render: r => offerBtn(r.st) },
  ];
  return (
    <Panel flush title={`Available: ${JOB_LABEL(job)}`} right={<span class="row"><label for="personnel-job" class="small muted">Job</label><Select id="personnel-job" value={job} onChange={setJob} options={[...COACH_ROLES, ...STAFF_ROLES].map(j => ({ value: j as Job, label: JOB_LABEL(j) }))} /></span>}>
      <div style={{ padding: '6px 10px' }}>
        <Note>{holder ? <>Currently held by <b>{holder}</b>. </> : <span class="warn">This job is vacant. </span>}
          {job === 'HC' ? (t.hc ? 'You can look, but you may only offer the head-coach job once it is vacant.' : 'The list includes coordinators on other clubs, who can leave only for a head-coaching job. A new head coach will propose his own coordinators.')
            : isCoachJob(job) ? 'Coordinators are normally proposed by the head coach, but you may make an offer yourself.' : WHAT[job]} Candidates answer in one to three days and may have other suitors.</Note>
      </div>
      {isCoachJob(job)
        ? <Table key={job} rows={coaches} cols={cCols} initialSort="ovr" rowKey={r => r.c.id} max={40} maxHeight={560} empty="Nobody is available for this job right now." />
        : <Table key={job} rows={staff} cols={sCols} initialSort="ovr" rowKey={r => r.st.id} max={40} maxHeight={560} empty="Nobody is available for this job right now." />}
      {offer && <OfferModal person={offer} job={job} onClose={() => setOffer(null)} />}
    </Panel>
  );
}

function Pending() {
  const s = useGame();
  const list = staffOffers(s).filter(o => o.team === s.userTeam).slice().reverse();
  const cols: Col<StaffOffer>[] = [
    { key: 'name', label: 'Name', render: o => o.kind === 'coach' && s.coaches[o.personId] ? <CoachLink id={o.personId} /> : s.staff[o.personId]?.name ?? s.coaches[o.personId]?.name ?? <span class="dim">Hired (see Your staff)</span> },
    { key: 'job', label: 'Job', render: o => JOB_LABEL(o.role as Job) },
    { key: 'sal', label: 'Salary', align: 'r', sort: o => o.salary, render: o => <Money v={o.salary} d={2} /> },
    { key: 'yrs', label: 'Years', align: 'r', render: o => o.years },
    { key: 'date', label: 'Offered', sort: o => o.date, render: o => fmtDate(o.date, false) },
    { key: 'decide', label: 'Answer', sort: o => o.decide, render: o => o.status === 'pending' ? `Expected ${fmtDate(o.decide, false)}` : fmtDate(o.decide, false) },
    { key: 'status', label: 'Status', render: o => <Pill kind={o.status === 'accepted' ? 'good' : o.status === 'rejected' ? 'bad' : 'info'}>{o.status === 'pending' ? 'Waiting for an answer' : o.status === 'accepted' ? 'Accepted' : 'Declined or replaced'}</Pill> },
  ];
  return (
    <Panel title="Your Job Offers" flush>
      <Table rows={list} cols={cols} rowKey={o => o.id} empty="You have made no job offers. Pick a candidate under Available and make an offer." />
      <div style={{ padding: '6px 10px' }}><Note>A new offer to the same person replaces your earlier one. When a candidate declines, his message in the inbox says what he is looking for.</Note></div>
    </Panel>
  );
}

export function Personnel({ tab, job: job0 }: { tab?: string; job?: string }) {
  const s = useGame(); const t = s.teams[s.userTeam];
  const pendingCount = staffOffers(s).filter(o => o.team === s.userTeam && o.status === 'pending').length;
  const [view, setView] = useState<'staff' | 'available' | 'offers'>(tab === 'available' || tab === 'offers' ? tab : 'staff');
  const vacant: Job | undefined = !t.hc ? 'HC' : STAFF_ROLES.find(r => !t[STAFF_SLOT[r]]);
  const [job, setJob] = useState<Job>(([...COACH_ROLES, ...STAFF_ROLES] as string[]).includes(job0 ?? '') ? job0 as Job : vacant ?? 'SCOUT');
  return (
    <div class="stack">
      <div class="row" style={{ justifyContent: 'space-between' }}>
        <Seg id="personnel-view" value={view} onChange={setView} options={[{ value: 'staff', label: 'Your staff' }, { value: 'available', label: 'Available' }, { value: 'offers', label: `Pending offers${pendingCount ? ` (${pendingCount})` : ''}` }]} />
        <OfficeNav here="personnel" links={['owner', 'finances']} />
      </div>
      {view === 'staff' && <YourStaff />}
      {view === 'available' && <Available job={job} setJob={setJob} />}
      {view === 'offers' && <Pending />}
    </div>
  );
}
