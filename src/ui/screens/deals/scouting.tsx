// Scouting: assignment grid, watch list, prospect list and the user's draft board.
import { useMemo, useRef, useState } from 'preact/hooks';
import type { GameState, Prospect, Player, PosGroup } from '../../../engine/types';
import { POS_GROUPS, GROUP_OF } from '../../../engine/types';
import * as SC from '../../../engine/scouting';
import { wordGrade, gradeColor, SCOUT_CONF_KEY, SCOUT_PREF_LABEL } from '../../../engine/people';
import { eventDate } from '../../../engine/calendar';
import { fmtDate, fmtHt } from '../../../engine/util';
import { useGame, act, toast, go, store } from '../../store';
import { Panel, Table, Rt, Money, Pill, PlayerLink, Select, view, posRank, type Col } from '../../kit';

const available = (p: Prospect) => !p.drafted;
const confRow = (c: string) => (SCOUT_CONF_KEY[c] && c !== 'NFL' ? c : 'Other');
const COLLEGE_ROWS = ['SEC', 'Big Ten', 'Big 12', 'ACC'];

// ------------------------------------------------------------------------------------------- assignments
function cellInfo(s: GameState) {
  const count: Record<string, Record<string, number>> = {}; const sample: Record<string, Record<string, (Player | Prospect)[]>> = {};
  const put = (row: string, g: PosGroup, x: Player | Prospect) => {
    (count[row] ??= {})[g] = (count[row][g] ?? 0) + 1; const a = ((sample[row] ??= {})[g] ??= []); if (a.length < 6) a.push(x);
  };
  for (const id in s.prospects) { const p = s.prospects[id]; if (p.drafted || p.declared === false) continue; put(confRow(p.conf), GROUP_OF[p.pos], p); }
  for (const id in s.players) { const p = s.players[id]; if (!p.team || p.team === s.userTeam || p.status === 'FA' || p.status === 'RET' || p.status === 'DRAFT') continue; put('NFL', GROUP_OF[p.pos], p); }
  const acc: Record<string, Record<string, number | null>> = {};
  for (const row of [...SC.SCOUT_ROWS, 'Other']) for (const g of POS_GROUPS) { const xs = sample[row]?.[g] ?? []; (acc[row] ??= {})[g] = xs.length ? xs.reduce((t, x) => t + SC.accuracy(s, x), 0) / xs.length : null; }
  return { count, acc };
}
const ACC_KIND = (a: number) => (a >= 0.72 ? 'good' : a >= 0.56 ? 'info' : a >= 0.4 ? 'warn' : 'bad');

function stages(s: GameState) {
  const draft = eventDate(s, 'draft'); const y = draft.slice(0, 4);
  const list = [
    { key: 'reports', label: 'Weekly reports', when: 'Autumn', from: eventDate(s, 'kickoff'), text: 'Your scouts file reports through the college season; reads sharpen week by week.' },
    { key: 'allstar', label: 'All-star games', when: 'January', from: `${y}-01-18`, text: 'Underclassmen declare and seniors meet in the all-star games.' },
    { key: 'combine', label: 'Scouting combine', when: 'February', from: eventDate(s, 'combine'), text: 'Workout numbers are published and every read improves.' },
    { key: 'prodays', label: 'Pro days', when: 'March', from: eventDate(s, 'proDays'), text: 'Campus workouts fill in the players who skipped the combine.' },
    { key: 'visits', label: 'Top-30 visits', when: 'April', from: eventDate(s, 'visits'), text: 'Bring in up to 30 prospects for a medical grade and a character check.' },
    { key: 'draft', label: 'Draft', when: fmtDate(draft, false), from: draft, text: 'Seven rounds. Your board decides what your staff does when you are away.' },
  ];
  let cur = -1; list.forEach((x, i) => { if (s.date >= x.from) cur = i; });
  return { list, cur };
}

export function ScoutingScreen() {
  const s = useGame(); const team = s.teams[s.userTeam]; const scout = team.scout ? s.staff[team.scout] : undefined;
  const pools = SC.scoutingPools(s), used = SC.effortUsed(s);
  const info = useMemo(() => cellInfo(s), [store.version]);
  const st = stages(s);
  const set = (row: string, g: PosGroup, n: number) => {
    const cur = s.scouting.effort[row]?.[g] ?? 0; const next = n === cur ? n - 1 : n;
    const ok = act(x => SC.setEffort(x, row, g, next));
    if (!ok) toast(row === 'NFL' ? 'The pro scouting pool is used up. Take effort away from another NFL cell first, or ask for a larger pro scouting budget.' : 'The college scouting pool is used up. Take effort away from another college cell first, or ask for a larger college scouting budget.');
  };
  const poolLine = (label: string, u: number, p: number) => (
    <div><div class="row tight"><span class="muted grow">{label}</span><b class={u >= p ? 'warn' : ''}>{u} of {p} used</b><span class="dim">({Math.max(0, p - u)} available)</span></div>
      <div class="pips deals-poolpips">{Array.from({ length: p }, (_, i) => <i class={i < u ? 'on' : ''} />)}</div></div>
  );
  return (
    <div class="stack">
      <div class="grid cols-3">
        <Panel title="Scouting effort">
          <div class="stack" style={{ gap: '8px' }}>
            {poolLine('College pool (SEC, Big Ten, Big 12, ACC)', used.college, pools.college)}
            {poolLine('Pro pool (NFL)', used.pro, pools.pro)}
            <div class="row tight"><span class="muted grow">College scouting budget</span><Money v={team.finance.scoutingCollege} /></div>
            <div class="row tight"><span class="muted grow">Pro scouting budget</span><Money v={team.finance.scoutingPro} /></div>
            <div class="row"><button class="btn" id="scout-auto" onClick={() => { act(x => SC.autoAllocate(x)); toast('The head scout has set the assignments.'); }}>Let the head scout allocate</button>
              <button class="btn" id="scout-budget" onClick={() => go('finances')}>Open budgets</button></div>
          </div>
        </Panel>
        <Panel title="Head scout">
          {!scout ? <div class="warn">You have no head scout. Reads on every player are poor until you hire one (Front Office, Personnel).</div> : (
            <div class="stack" style={{ gap: '6px' }}>
              <div class="row tight"><a class="link bold" onClick={() => go('personnel')}>{scout.name}</a><span class="dim">age {scout.age}, {scout.exp} years of experience</span></div>
              <div class="deals-grades">
                {[['NFL', 'NFL players'], ['SEC', 'SEC'], ['Big Ten', 'Big Ten'], ['Big 12', 'Big 12'], ['ACC', 'ACC']].map(([k, label]) => { const v = scout.ratings[SCOUT_CONF_KEY[k]] ?? 50; return <><span class="muted">{label}</span><b style={{ color: gradeColor(v) }}>{wordGrade(v)}</b></>; })}
                <span class="muted">Preference</span><b>{SCOUT_PREF_LABEL(scout.pref)}</b>
              </div>
              <div class="dim small">Prospects from outside the four conferences are scouted at the average of his four college ratings, with the average effort you spend on that position group.</div>
            </div>
          )}
        </Panel>
        <Panel title="Scouting calendar">
          <div class="stack" style={{ gap: '2px' }}>
            {st.list.map((x, i) => <div class={`deals-stage ${i === st.cur ? 'on' : ''}`}><b>{x.label}</b><span class="muted">{x.when}</span>{i === st.cur && <Pill kind="good">Now</Pill>}{i === st.cur && <div class="small muted deals-stagetext">{x.text}</div>}</div>)}
          </div>
        </Panel>
      </div>
      <Panel title="Assignments" flush right={<span class="dim small">Click a pip to set effort from 0 to 3. Each cell shows the players there and how accurate your reads are now.</span>}>
        <div class="scroll-x">
          <table class="t deals-grid">
            <thead><tr><th>Where</th>{POS_GROUPS.map(g => <th class="c">{g}</th>)}</tr></thead>
            <tbody>
              {SC.SCOUT_ROWS.map(row => (
                <tr class={row === 'NFL' ? 'deals-nfl' : ''}>
                  <td><b>{row}</b><div class="dim small">{row === 'NFL' ? 'Players on other clubs' : 'Draft prospects'}{scout ? <> · <span style={{ color: gradeColor(scout.ratings[SCOUT_CONF_KEY[row]] ?? 50) }}>{wordGrade(scout.ratings[SCOUT_CONF_KEY[row]] ?? 50)}</span></> : null}</div></td>
                  {POS_GROUPS.map(g => {
                    const e = s.scouting.effort[row]?.[g] ?? 0; const a = info.acc[row]?.[g]; const n = info.count[row]?.[g] ?? 0;
                    return (
                      <td class="c">
                        <div class="pips deals-cellpips" role="group" aria-label={`${row} ${g} effort`}>
                          {[1, 2, 3].map(i => <button id={`eff-${row.replace(' ', '')}-${g.replace('/', '')}-${i}`} class={i <= e ? 'on' : ''} title={i === e ? `Lower effort to ${i - 1}` : `Set effort to ${i}`} aria-label={`${row} ${g}: set effort ${i}`} onClick={() => set(row, g, i)} />)}
                        </div>
                        <div class="small"><b>{n}</b> <span class="dim">{row === 'NFL' ? 'players' : 'prospects'}</span></div>
                        <div class={`small ${a == null ? 'dim' : ACC_KIND(a)}`}>{a == null ? 'Nobody to scout' : SC.ACC_LABEL(a)}</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <td><b>Other schools</b><div class="dim small">Average of the four ratings</div></td>
                {POS_GROUPS.map(g => { const a = info.acc.Other?.[g]; const n = info.count.Other?.[g] ?? 0; return <td class="c"><div class="small"><b>{n}</b> <span class="dim">prospects</span></div><div class={`small ${a == null ? 'dim' : ACC_KIND(a)}`}>{a == null ? '-' : SC.ACC_LABEL(a)}</div></td>; })}
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- watch list
export function WatchScreen() {
  const s = useGame(); const [q, setQ] = useState('');
  const watch = s.scouting.watch.map(id => s.prospects[id]).filter(Boolean) as Prospect[];
  const visits = s.scouting.visits.map(id => ({ id, p: s.prospects[id] as Prospect | undefined, pl: s.players[id] as Player | undefined, v: s.scouting.views[id] }));
  const hits = q.trim().length >= 2 ? Object.values(s.prospects).filter(p => available(p) && !s.scouting.watch.includes(p.id) && p.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => (a.consensusRank ?? 999) - (b.consensusRank ?? 999)).slice(0, 8) : [];
  const toggle = (id: string) => { const ok = act(x => SC.toggleWatch(x, id)); if (!ok) toast(`The watch list is full (${SC.WATCH_MAX}). Remove a prospect before adding another.`); };
  const visit = (id: string) => { const err = act(x => SC.scheduleVisit(x, id)); toast(err ?? 'Visit completed. The medical grade and character check are in.'); };
  const visitsOpen = s.date >= eventDate(s, 'visits') && s.date < eventDate(s, 'draft');
  const cols: Col<Prospect>[] = [
    { key: 'cr', label: 'Media', title: 'Media consensus rank', align: 'r', sort: p => -(p.consensusRank ?? 999), render: p => p.consensusRank ?? <span class="dim">-</span> },
    { key: 'name', label: 'Prospect', sort: p => p.name, render: p => <PlayerLink id={p.id} /> },
    { key: 'pos', label: 'Pos', sort: p => -posRank(p.pos), render: p => p.pos },
    { key: 'school', label: 'School', sort: p => p.school, render: p => p.school },
    { key: 'conf', label: 'Conference', sort: p => p.conf, render: p => p.conf },
    { key: 'ovr', label: 'OVR', align: 'r', sort: p => view(p).ovr, render: p => <Rt v={view(p).ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: p => view(p).schemeOvr, render: p => <Rt v={view(p).schemeOvr} /> },
    { key: 'pot', label: 'POT', align: 'r', sort: p => view(p).pot, render: p => <Rt v={view(p).pot} dim /> },
    { key: 'acc', label: 'Accuracy', sort: p => view(p).acc, render: p => SC.ACC_LABEL(view(p).acc) },
    { key: 'visit', label: 'Visit', render: p => (s.scouting.visits.includes(p.id) ? <span class="good">Visited</span> : <button class="btn sm" disabled={!visitsOpen || s.scouting.visits.length >= SC.VISIT_MAX} title={visitsOpen ? 'Bring him in for a pre-draft visit' : 'Visits are allowed from April 1 until the day before the draft'} onClick={() => visit(p.id)}>Schedule visit</button>) },
    { key: 'board', label: 'Board', render: p => { const i = s.scouting.board.indexOf(p.id); return i >= 0 ? <span class="dim">No. {i + 1}</span> : <button class="btn sm" onClick={() => act(x => { x.scouting.board.push(p.id); })}>Add to board</button>; } },
    { key: 'rm', label: '', render: p => <button class="btn sm" onClick={() => toggle(p.id)}>Remove</button> },
  ];
  return (
    <div class="grid cols-3">
      <div class="col-span-2 stack">
        <Panel title={`Watch list (${watch.length} of ${SC.WATCH_MAX})`} flush right={<span class="dim small">Watched prospects get extra attention: their reads are noticeably more accurate.</span>}>
          <Table rows={watch} cols={cols} rowKey={p => p.id} empty="Nobody on the watch list. Add prospects with the search on the right or the star on the Prospects screen." />
        </Panel>
        <Panel title={`Pre-draft visits (${s.scouting.visits.length} of ${SC.VISIT_MAX} used)`} flush right={<span class="dim small">{visitsOpen ? 'Visits are open until the day before the draft.' : `Visits open on ${fmtDate(eventDate(s, 'visits'), false)}.`}</span>}>
          <table class="t">
            <thead><tr><th>Prospect</th><th>Pos</th><th>School</th><th class="c">Medical grade</th><th>Character</th><th>Status</th></tr></thead>
            <tbody>
              {visits.map(x => <tr key={x.id}>
                <td><PlayerLink id={x.id} name={x.p?.name ?? x.pl?.name} /></td><td>{x.p?.pos ?? x.pl?.pos}</td><td>{x.p?.school ?? x.pl?.college ?? '-'}</td>
                <td class="c"><b class={x.v?.medicalGrade ? (x.v.medicalGrade <= 'B' ? 'good' : x.v.medicalGrade === 'C' ? 'warn' : 'bad') : 'dim'}>{x.v?.medicalGrade ?? '-'}</b></td>
                <td>{x.v?.characterFlag == null ? <span class="dim">-</span> : x.v.characterFlag ? <Pill kind="bad">Character concern</Pill> : <Pill kind="good">No concerns</Pill>}</td>
                <td>{x.p?.drafted ? <span class="muted">Drafted by {x.p.drafted.team}</span> : x.p ? 'Available' : <span class="dim">-</span>}</td>
              </tr>)}
              {!visits.length && <tr><td colSpan={6} class="dim" style={{ padding: '10px' }}>No visits yet. You may bring in up to {SC.VISIT_MAX} prospects in April; each visit gets a medical grade from the team doctor and a character check.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
      <Panel title="Quick add">
        <label for="watch-q" class="muted small">Find a prospect by name</label>
        <input id="watch-q" type="search" placeholder="Type at least two letters" value={q} style={{ width: '100%' }} onInput={e => setQ((e.target as HTMLInputElement).value)} />
        <div class="stack" style={{ gap: '4px', marginTop: '8px' }}>
          {hits.map(p => <div class="row tight"><span class="grow"><span class="muted">{p.pos}</span> <PlayerLink id={p.id} /> <span class="dim small">{p.school}{p.consensusRank ? `, media No. ${p.consensusRank}` : ''}</span></span><button class="btn sm" id={`watch-add-${p.id}`} onClick={() => toggle(p.id)}>Add to watch list</button></div>)}
          {q.trim().length >= 2 && !hits.length && <div class="dim">No available prospect matches that name.</div>}
        </div>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- prospects
type PRow = { p: Prospect; ovr: number; sch: number; pot: number; acc: number; board: number; watch: boolean };
export function ProspectsScreen() {
  const s = useGame();
  const [conf, setConf] = useState('ALL'); const [group, setGroup] = useState<PosGroup | 'ALL'>('ALL'); const [q, setQ] = useState(''); const [kind, setKind] = useState<'all' | 'real' | 'fict'>('all');
  const all: PRow[] = useMemo(() => {
    const bi = new Map(s.scouting.board.map((id, i) => [id, i + 1] as const)); const w = new Set(s.scouting.watch);
    return Object.values(s.prospects).filter(available).map(p => { const v = view(p); return { p, ovr: v.ovr, sch: v.schemeOvr, pot: v.pot, acc: v.acc, board: bi.get(p.id) ?? 0, watch: w.has(p.id) }; });
  }, [store.version]);
  const ql = q.trim().toLowerCase();
  const rows = all.filter(r => (conf === 'ALL' || confRow(r.p.conf) === conf) && (group === 'ALL' || GROUP_OF[r.p.pos] === group) && (kind === 'all' || (kind === 'real') === r.p.real) && (!ql || r.p.name.toLowerCase().includes(ql) || r.p.school.toLowerCase().includes(ql)));
  const toggle = (id: string) => { const ok = act(x => SC.toggleWatch(x, id)); if (!ok) toast(`The watch list is full (${SC.WATCH_MAX}). Remove a prospect on the Watch List screen first.`); };
  const cols: Col<PRow>[] = [
    { key: 'board', label: 'Board', title: 'Rank on your board', align: 'r', sort: r => -(r.board || 9999), render: r => r.board || <span class="dim">-</span> },
    { key: 'cr', label: 'Media', title: 'Media consensus rank', align: 'r', sort: r => -(r.p.consensusRank ?? 9999), render: r => r.p.consensusRank ?? <span class="dim">-</span> },
    { key: 'name', label: 'Prospect', sort: r => r.p.name, render: r => <><PlayerLink id={r.p.id} />{s.scouting.dnd.includes(r.p.id) && <span class="bad small"> Do not draft</span>}</> },
    { key: 'pos', label: 'Pos', sort: r => -posRank(r.p.pos), render: r => r.p.pos },
    { key: 'school', label: 'School', sort: r => r.p.school, render: r => r.p.school },
    { key: 'conf', label: 'Conf', sort: r => r.p.conf, render: r => r.p.conf },
    { key: 'cls', label: 'Class', sort: r => r.p.classYear, render: r => <>{r.p.classYear}{r.p.declared === false && <span class="dim small" title="Underclassman who has not declared for the draft yet"> undeclared</span>}</> },
    { key: 'ht', label: 'Ht', align: 'r', sort: r => r.p.ht ?? 0, render: r => fmtHt(r.p.ht) },
    { key: 'wt', label: 'Wt', align: 'r', sort: r => r.p.wt ?? 0, render: r => r.p.wt ?? '-' },
    { key: 'forty', label: '40', title: 'Forty-yard dash at the combine or pro day', align: 'r', sort: r => -(r.p.combine?.done && r.p.combine.forty ? r.p.combine.forty : 9), render: r => (r.p.combine?.done && r.p.combine.forty ? r.p.combine.forty.toFixed(2) : <span class="dim">-</span>) },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => r.ovr, render: r => <Rt v={r.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'pot', label: 'POT', align: 'r', sort: r => r.pot, render: r => <Rt v={r.pot} dim /> },
    { key: 'acc', label: 'Accuracy', sort: r => r.acc, render: r => SC.ACC_LABEL(r.acc) },
    { key: 'med', label: 'Med', title: 'Medical grade (after a visit)', align: 'c', sort: r => s.scouting.views[r.p.id]?.medicalGrade ?? 'Z', render: r => s.scouting.views[r.p.id]?.medicalGrade ?? <span class="dim">-</span> },
    { key: 'chr', label: 'Character', title: 'Character check (after a visit)', render: r => { const f = s.scouting.views[r.p.id]?.characterFlag; return f == null ? <span class="dim">-</span> : f ? <span class="bad">Concern</span> : <span class="good">Clean</span>; } },
    { key: 'watch', label: 'Watch', align: 'c', sort: r => (r.watch ? 1 : 0), render: r => <button class={`deals-star ${r.watch ? 'on' : ''}`} aria-label={r.watch ? 'Remove from watch list' : 'Add to watch list'} title={r.watch ? 'Remove from watch list' : 'Add to watch list'} onClick={() => toggle(r.p.id)}>{r.watch ? '★' : '☆'}</button> },
    { key: 'add', label: '', render: r => (r.board ? <span class="dim small">On board</span> : <button class="btn sm" onClick={() => act(x => { if (!x.scouting.board.includes(r.p.id)) x.scouting.board.push(r.p.id); })}>Add to board</button>) },
  ];
  return (
    <Panel title={`Draft prospects (${rows.length} of ${all.length})`} flush right={
      <div class="row tight">
        <Select id="pros-conf" title="Conference" value={conf} onChange={setConf} options={[{ value: 'ALL', label: 'All conferences' }, ...COLLEGE_ROWS.map(c => ({ value: c, label: c })), { value: 'Other', label: 'Other schools' }]} />
        <Select id="pros-group" title="Position group" value={group} onChange={setGroup} options={[{ value: 'ALL' as const, label: 'All positions' }, ...POS_GROUPS.map(g => ({ value: g, label: g }))]} />
        <Select id="pros-kind" title="Real or fictional" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Real and fictional' }, { value: 'real', label: 'Real prospects' }, { value: 'fict', label: 'Fictional prospects' }]} />
        <input id="pros-q" type="search" placeholder="Name or school" value={q} style={{ width: '150px' }} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      </div>}>
      <Table key={`${conf}|${group}|${kind}|${ql}`} rows={rows} cols={cols} initialSort="cr" max={150} rowKey={r => r.p.id} empty={all.length ? 'No prospect matches these filters.' : 'The next draft class has not been published yet.'} />
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------- board
/** Tier starts derived from the stored tier numbers: ids whose tier is higher than the row above. */
function tierStarts(s: GameState, board: string[]): Set<string> {
  const out = new Set<string>(); let prev = 1; const tiers = s.scouting.tiers ?? {};
  board.forEach((id, i) => { const t = tiers[id] ?? prev; if (i > 0 && t > prev) out.add(id); prev = Math.max(prev, t); });
  return out;
}
function writeTiers(s: GameState, starts: Set<string>) {
  const tiers: Record<string, number> = {}; let t = 1;
  s.scouting.board.forEach((id, i) => { if (i > 0 && starts.has(id)) t++; tiers[id] = t; });
  s.scouting.tiers = tiers;
}
function tidyBoard(s: GameState) { const seen = new Set<string>(); s.scouting.board = s.scouting.board.filter(id => { const p = s.prospects[id]; if (!p || p.drafted || seen.has(id)) return false; seen.add(id); return true; }); }
function moveOnBoard(s: GameState, id: string, to: number) {
  tidyBoard(s); const b = s.scouting.board; const from = b.indexOf(id); if (from < 0) return;
  const starts = tierStarts(s, b);
  if (starts.has(id)) { starts.delete(id); const nxt = b[from + 1]; if (nxt) starts.add(nxt); }   // the divider stays where it was
  b.splice(from, 1); b.splice(Math.max(0, Math.min(b.length, to)), 0, id);
  writeTiers(s, starts);
}

export function BoardScreen() {
  const s = useGame(); const [limit, setLimit] = useState(150); const drag = useRef<string | null>(null); const [over, setOver] = useState<string | null>(null);
  const rows = useMemo(() => {
    const seen = new Set<string>(); const list = s.scouting.board.filter(id => { const p = s.prospects[id]; if (!p || p.drafted || seen.has(id)) return false; seen.add(id); return true; });
    return list;
  }, [store.version]);
  const starts = tierStarts(s, rows); const dnd = new Set(s.scouting.dnd);
  const move = (id: string, to: number) => act(x => moveOnBoard(x, id, to));
  const toggleTier = (id: string) => act(x => { tidyBoard(x); const st = tierStarts(x, x.scouting.board); if (st.has(id)) st.delete(id); else st.add(id); writeTiers(x, st); });
  const toggleDnd = (id: string) => act(x => { const i = x.scouting.dnd.indexOf(id); if (i >= 0) x.scouting.dnd.splice(i, 1); else x.scouting.dnd.push(id); });
  const remove = (id: string) => act(x => { tidyBoard(x); const st = tierStarts(x, x.scouting.board); const b = x.scouting.board; const i = b.indexOf(id); if (i < 0) return; if (st.has(id)) { st.delete(id); if (b[i + 1]) st.add(b[i + 1]); } b.splice(i, 1); writeTiers(x, st); });
  const auto = () => { act(x => { SC.autoBoard(x); x.scouting.tiers = {}; }); toast('The head scout has rebuilt your board from his own grades.'); };
  const dndOff = s.scouting.dnd.filter(id => s.prospects[id] && !s.prospects[id].drafted && !rows.includes(id));
  let tier = 1;
  return (
    <div class="grid cols-4">
      <div class="col-span-3">
        <Panel title={`My board (${rows.length} prospects)`} flush right={<div class="row tight"><span class="dim small">Drag a row to reorder. Your staff drafts from this list when you are away.</span><button class="btn" id="board-auto" onClick={auto}>Let the head scout build the board</button></div>}>
          <div class="scroll-x">
            <table class="t deals-board">
              <thead><tr><th class="r">Rank</th><th>Move</th><th>Pos</th><th>Prospect</th><th>School</th><th class="r">OVR</th><th class="r" title="Rating in your scheme">SCH</th><th class="r">POT</th><th class="r" title="Media consensus rank">Media</th><th class="r" title="Media rank minus your rank: positive means you like him more than the media does">Difference</th><th>Tier</th><th>Tag</th><th /></tr></thead>
              <tbody>
                {!rows.length && <tr><td colSpan={13} class="dim" style={{ padding: '10px' }}>Your board is empty. Add prospects from the Prospects screen, or let the head scout build it.</td></tr>}
                {rows.slice(0, limit).map((id, i) => {
                  const p = s.prospects[id]; const v = view(p); const isStart = i > 0 && starts.has(id); if (isStart) tier++;
                  const diff = p.consensusRank != null ? p.consensusRank - (i + 1) : null;
                  return [
                    (i === 0 || isStart) && <tr class="group" key={`t${id}`}><td colSpan={13}>Tier {tier}</td></tr>,
                    <tr key={id} class={`${over === id ? 'deals-over' : ''} ${dnd.has(id) ? 'deals-dnd' : ''}`} draggable onDragStart={e => { drag.current = id; e.dataTransfer?.setData('text/plain', id); }} onDragOver={e => { e.preventDefault(); if (over !== id) setOver(id); }} onDragLeave={() => setOver(o => (o === id ? null : o))}
                      onDrop={e => { e.preventDefault(); setOver(null); const d = drag.current; drag.current = null; if (d && d !== id) move(d, i); }}>
                      <td class="r"><b>{i + 1}</b></td>
                      <td><span class="row tight" style={{ flexWrap: 'nowrap' }}>
                        <button class="btn sm" aria-label="Move to the top" title="Move to the top" disabled={i === 0} onClick={() => move(id, 0)}>Top</button>
                        <button class="btn sm" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => move(id, i - 1)}>▲</button>
                        <button class="btn sm" aria-label="Move down" title="Move down" disabled={i === rows.length - 1} onClick={() => move(id, i + 1)}>▼</button>
                      </span></td>
                      <td>{p.pos}</td><td><PlayerLink id={id} /></td><td>{p.school}</td>
                      <td class="r"><Rt v={v.ovr} /></td><td class="r"><Rt v={v.schemeOvr} /></td><td class="r"><Rt v={v.pot} dim /></td>
                      <td class="r">{p.consensusRank ?? <span class="dim">-</span>}</td>
                      <td class="r">{diff == null ? <span class="dim">-</span> : <span class={diff > 0 ? 'good' : diff < 0 ? 'bad' : 'dim'}>{diff > 0 ? '+' : ''}{diff}</span>}</td>
                      <td>{i > 0 && <button class="btn sm" onClick={() => toggleTier(id)}>{isStart ? 'Remove tier break' : 'Start new tier here'}</button>}</td>
                      <td><button class={`btn sm ${dnd.has(id) ? 'danger' : ''}`} onClick={() => toggleDnd(id)}>{dnd.has(id) ? 'Do not draft: on' : 'Do not draft'}</button></td>
                      <td><button class="btn sm" onClick={() => remove(id)}>Remove</button></td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
          {rows.length > limit && <div class="row" style={{ padding: '6px' }}><button class="btn sm" id="board-more" onClick={() => setLimit(l => l + 150)}>Show more ({rows.length - limit} more)</button></div>}
        </Panel>
      </div>
      <div class="stack">
        <Panel title="How the board is used">
          <div class="muted">When your club is on the clock and you auto-draft (or the staff drafts for you), the highest available player on this board is taken. Players tagged "Do not draft" are skipped, and no kicker, punter or long snapper is taken before round 5.</div>
          <div class="row" style={{ marginTop: '8px' }}><button class="btn" onClick={() => go('prospects')}>Open the prospect list</button><button class="btn" onClick={() => go('draft')}>Open the Draft Room</button></div>
        </Panel>
        <Panel title={`Do not draft (${s.scouting.dnd.length})`}>
          {!s.scouting.dnd.length && <div class="dim">Nobody is tagged.</div>}
          {s.scouting.dnd.filter(id => s.prospects[id]).map(id => <div class="row tight"><span class="grow"><span class="muted">{s.prospects[id].pos}</span> <PlayerLink id={id} />{dndOff.includes(id) && <span class="dim small"> (not on your board)</span>}</span><button class="btn sm" onClick={() => toggleDnd(id)}>Clear tag</button></div>)}
        </Panel>
      </div>
    </div>
  );
}
