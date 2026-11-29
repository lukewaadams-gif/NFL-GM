import { useMemo, useState } from 'preact/hooks';
import type { GameState, Player } from '../../../engine/types';
import { ALL_POS, GROUP_OF, POS_GROUPS } from '../../../engine/types';
import { act, go, store, toast, useGame } from '../../store';
import { Panel, Rt, Money, Pill, PlayerLink, TeamLink, Table, view, posRank, type Col } from '../../kit';
import { fmtDate, fmtMoney } from '../../../engine/util';
import { capYear, playerCapHit, teamCapSummary } from '../../../engine/cap';
import { marketValue, offerSummary } from '../../../engine/contracts';
import { signMinimum, claimWaiver, rosterCounts, LIMITS, inRegularSeason } from '../../../engine/roster';
import { recordStr } from '../../../engine/standings';
import { InjTag, keyStat, report, yearsLeft } from './common';

interface Row { p: Player; ovr: number; sch: number; pot: number }
interface Filters { pos: string; team: string; minAge: number; maxAge: number; minOvr: number; fa: boolean; name: string }
const START: Filters = { pos: 'all', team: 'all', minAge: 20, maxAge: 45, minOvr: 40, fa: false, name: '' };

function useRows(filter: (p: Player) => boolean, key: string): Row[] {
  const s = useGame(); const ver = store.version;
  return useMemo(() => Object.values(s.players).filter(filter).map(p => { const v = view(p); return { p, ovr: v.ovr, sch: v.schemeOvr, pot: v.pot }; }), [ver, key]);
}
function applyFilters(rows: Row[], f: Filters, s: GameState): Row[] {
  const q = f.name.trim().toLowerCase();
  return rows.filter(({ p, ovr }) => (f.pos === 'all' || p.pos === f.pos || GROUP_OF[p.pos] === f.pos)
    && (f.team === 'all' || (f.team === 'FA' ? p.status === 'FA' : p.team === f.team)) && (!f.fa || p.status === 'FA')
    && p.age >= f.minAge && p.age < f.maxAge + 1 && ovr >= f.minOvr && (!q || p.name.toLowerCase().includes(q)));
}
function FilterBar({ f, set, idp, teams, count }: { f: Filters; set: (f: Filters) => void; idp: string; teams: boolean; count: number }) {
  const s = useGame(); const num = (e: Event, d: number) => { const x = Number((e.target as HTMLInputElement).value); return Number.isFinite(x) ? x : d; };
  return (
    <div class="team-filters">
      <span><label for={`${idp}-name`}>Name</label><input id={`${idp}-name`} type="search" value={f.name} placeholder="Any" style={{ width: '150px' }} onInput={e => set({ ...f, name: (e.target as HTMLInputElement).value })} /></span>
      <span><label for={`${idp}-pos`}>Position</label><select id={`${idp}-pos`} value={f.pos} onChange={e => set({ ...f, pos: (e.target as HTMLSelectElement).value })}>
        <option value="all">All positions</option>{ALL_POS.map(x => <option value={x}>{x}</option>)}<optgroup label="Groups">{POS_GROUPS.filter(g => !ALL_POS.includes(g as never)).map(g => <option value={g}>{g}</option>)}</optgroup>
      </select></span>
      {teams && <span><label for={`${idp}-team`}>Team</label><select id={`${idp}-team`} value={f.team} onChange={e => set({ ...f, team: (e.target as HTMLSelectElement).value })}>
        <option value="all">All teams</option><option value="FA">Free agents</option>{Object.values(s.teams).sort((a, b) => a.name.localeCompare(b.name)).map(t => <option value={t.id}>{t.name}</option>)}
      </select></span>}
      <span><label for={`${idp}-minage`}>Age</label><input id={`${idp}-minage`} type="number" min={18} max={50} value={f.minAge} style={{ width: '58px' }} onInput={e => set({ ...f, minAge: num(e, 20) })} /> <label for={`${idp}-maxage`}>to</label><input id={`${idp}-maxage`} type="number" min={18} max={50} value={f.maxAge} style={{ width: '58px' }} onInput={e => set({ ...f, maxAge: num(e, 45) })} /></span>
      <span><label for={`${idp}-ovr`}>Minimum overall</label><input id={`${idp}-ovr`} type="number" min={25} max={99} value={f.minOvr} style={{ width: '58px' }} onInput={e => set({ ...f, minOvr: num(e, 40) })} /></span>
      {teams && <span class="row tight"><input id={`${idp}-fa`} type="checkbox" checked={f.fa} onChange={e => set({ ...f, fa: (e.target as HTMLInputElement).checked })} /><label for={`${idp}-fa`}>Free agents only</label></span>}
      <button id={`${idp}-clear`} class="btn sm" onClick={() => set(START)}>Clear filters</button>
      <span class="muted">{count} player{count === 1 ? '' : 's'}</span>
    </div>
  );
}
function baseCols(s: GameState, team: boolean): Col<Row>[] {
  const cy = capYear(s);
  const c: Col<Row>[] = [
    { key: 'pos', label: 'Pos', sort: r => posRank(r.p.pos) * 100 - r.ovr, render: r => r.p.pos },
    { key: 'name', label: 'Name', sort: r => r.p.last, render: r => <span><PlayerLink id={r.p.id} /> {r.p.inj && <InjTag p={r.p} />}</span> },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => Math.floor(r.p.age) },
    { key: 'exp', label: 'Exp', title: 'Seasons of experience', align: 'r', sort: r => r.p.exp, render: r => (r.p.exp ? r.p.exp : 'R') },
    { key: 'ovr', label: 'OVR', title: 'Overall rating', align: 'r', sort: r => r.ovr, render: r => <Rt v={r.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'pot', label: 'POT', title: 'Potential', align: 'r', sort: r => r.pot, render: r => <Rt v={r.pot} dim /> },
  ];
  if (team) c.push({ key: 'team', label: 'Team', sort: r => r.p.team ?? 'ZZZ', render: r => <TeamLink id={r.p.team} /> },
    { key: 'cap', label: `${cy} Cap`, title: 'Cap hit this league year', align: 'r', sort: r => (r.p.team ? playerCapHit(r.p, cy) : 0), render: r => (r.p.team && r.p.contract ? <Money v={playerCapHit(r.p, cy)} d={2} /> : <span class="dim">-</span>) },
    { key: 'yrs', label: 'Yrs', title: 'Contract years left including this one', align: 'r', sort: r => yearsLeft(s, r.p), render: r => yearsLeft(s, r.p) || '-' });
  c.push({ key: 'stat', label: `${s.season} Season`, render: r => <span class="muted">{keyStat(r.p, s.season) || keyStat(r.p, s.season - 1)}</span> });
  return c;
}

// ------------------------------------------------------------------ league-wide player search
export function Players() {
  const s = useGame(); const [f, setF] = useState<Filters>(START);
  const all = useRows(p => p.status !== 'RET' && p.status !== 'DRAFT', 'all');
  const rows = applyFilters(all, f, s);
  return (
    <div class="stack">
      <Panel title="Player Search"><FilterBar f={f} set={setF} idp="pls" teams count={rows.length} /></Panel>
      <Panel flush><Table key={JSON.stringify(f)} rows={rows} cols={baseCols(s, true)} initialSort="ovr" max={150} rowKey={r => r.p.id} empty="No player matches these filters. Widen the age range or lower the minimum overall." /></Panel>
    </div>
  );
}

// ------------------------------------------------------------------ free agents
export function FreeAgents() {
  const s = useGame(); const [f, setF] = useState<Filters>(START); const team = s.userTeam; const ver = store.version;
  const waived = new Set(s.waivers.map(w => w.pid));
  const all = useRows(p => p.status === 'FA' && !s.waivers.some(w => w.pid === p.id), 'fa');
  const rows = applyFilters(all, f, s); const season = inRegularSeason(s);
  const counts = rosterCounts(s, team); const space = useMemo(() => teamCapSummary(s, team).space, [ver]);
  const mine = s.offers.filter(o => o.team === team && o.status === 'pending' && o.kind !== 'staff' && s.players[o.pid]);
  const sign = (p: Player, ps: boolean) => report(act(st => signMinimum(st, p.id, team, ps)), ps ? `${p.name} signed to the practice squad.` : `${p.name} signed for the minimum.`);
  const cols: Col<Row>[] = [
    ...baseCols(s, false),
    { key: 'last', label: 'Last Team', sort: r => r.p.lastTeam ?? 'ZZZ', render: r => (r.p.lastTeam ? <TeamLink id={r.p.lastTeam} /> : <span class="dim">-</span>) },
    { key: 'ask', label: 'Asking (per year)', title: 'Estimate of what he would want a year', align: 'r', render: r => <Money v={marketValue(s, r.p).apy} d={2} /> },
    { key: 'talks', label: 'Talks', render: r => { const n = s.negotiations[r.p.id]; const o = mine.find(x => x.pid === r.p.id); return o ? <Pill kind="info">Your offer is in</Pill> : n && !n.closed && s.offers.some(x => x.pid === r.p.id && x.status === 'pending') ? <Pill kind="warn">Has offers</Pill> : <span class="dim">-</span>; } },
    { key: 'act', label: 'Actions', render: r => (
      <span class="row tight" style={{ flexWrap: 'nowrap' }}>
        <button id={`fa-talk-${r.p.id}`} class="btn sm primary" onClick={() => go('contract', { id: r.p.id })}>Talk</button>
        <button id={`fa-min-${r.p.id}`} class="btn sm" title="One-year contract at the league minimum for his experience" onClick={() => sign(r.p, false)}>Sign for minimum</button>
        {season && <button id={`fa-ps-${r.p.id}`} class="btn sm" onClick={() => sign(r.p, true)}>Sign to practice squad</button>}
      </span>
    ) },
  ];
  const offerCols: Col<typeof mine[number]>[] = [
    { key: 'p', label: 'Player', render: o => <span>{s.players[o.pid].pos} <PlayerLink id={o.pid} /></span> },
    { key: 'kind', label: 'Type', render: o => (o.kind === 'fa' ? 'Free agent' : 'Extension') },
    { key: 'date', label: 'Offered', render: o => fmtDate(o.date, false) },
    { key: 'terms', label: 'Your Offer', render: o => { const x = offerSummary(o.terms); return <span class="num">{x.years} yr, {fmtMoney(x.total)} ({fmtMoney(x.apy, 2)} a year, {fmtMoney(x.guaranteed)} guaranteed)</span>; } },
    { key: 'rivals', label: 'Rival Offers', align: 'r', render: o => s.offers.filter(x => x.pid === o.pid && x.status === 'pending' && x.team !== team).length },
    { key: 'dec', label: 'He Answers By', render: o => { const d = s.negotiations[o.pid]?.decisionDate; return d ? fmtDate(d) : <span class="dim">Not set</span>; } },
    { key: 'act', label: 'Actions', render: o => (
      <span class="row tight">
        <button id={`offer-open-${o.id}`} class="btn sm" onClick={() => go('contract', { id: o.pid })}>Open talks</button>
        <button id={`offer-withdraw-${o.id}`} class="btn sm danger" onClick={() => { act(st => { const x = st.offers.find(y => y.id === o.id); if (x) x.status = 'withdrawn'; st.negotiations[o.pid]?.history.push({ date: st.date, who: 'you', text: 'Offer withdrawn.' }); }); toast('Offer withdrawn.'); }}>Withdraw offer</button>
      </span>
    ) },
  ];
  return (
    <div class="stack">
      <Panel title={`Your Pending Offers (${mine.length})`} right={<span class="small muted">Cap space <Money v={space} d={2} sign /> · Active {counts.active}/{season ? LIMITS.active : LIMITS.offseason} · Practice squad {counts.ps}/{LIMITS.ps}</span>} flush>
        <Table rows={mine} cols={offerCols} plain empty="You have no offers out. Use Talk in the list below to open contract talks." />
      </Panel>
      <Panel title="Free Agents" right={waived.size > 0 ? <a class="link small" onClick={() => go('waivers')}>{waived.size} player{waived.size === 1 ? '' : 's'} on waivers</a> : undefined}><FilterBar f={f} set={setF} idp="fa" teams={false} count={rows.length} /></Panel>
      <Panel flush><Table key={JSON.stringify(f)} rows={rows} cols={cols} initialSort="ovr" max={150} rowKey={r => r.p.id} empty="No free agent matches these filters." /></Panel>
    </div>
  );
}

// ------------------------------------------------------------------ waiver wire
export function Waivers() {
  const s = useGame(); const team = s.userTeam;
  const order = Object.values(s.teams).sort((a, b) => (a.record.w - a.record.l) - (b.record.w - b.record.l));
  const myRank = order.findIndex(t => t.id === team) + 1;
  const rows = s.waivers.filter(w => s.players[w.pid]).map(w => { const p = s.players[w.pid]; const v = view(p); return { w, p, ovr: v.ovr, sch: v.schemeOvr, pot: v.pot }; });
  type WR = typeof rows[number];
  const cols: Col<WR>[] = [
    { key: 'pos', label: 'Pos', sort: r => posRank(r.p.pos), render: r => r.p.pos },
    { key: 'name', label: 'Name', sort: r => r.p.last, render: r => <span><PlayerLink id={r.p.id} /> {r.p.inj && <InjTag p={r.p} />}</span> },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => Math.floor(r.p.age) },
    { key: 'exp', label: 'Exp', align: 'r', sort: r => r.p.exp, render: r => (r.p.exp ? r.p.exp : 'R') },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => r.ovr, render: r => <Rt v={r.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'pot', label: 'POT', align: 'r', sort: r => r.pot, render: r => <Rt v={r.pot} dim /> },
    { key: 'from', label: 'Waived By', sort: r => r.w.from, render: r => <TeamLink id={r.w.from} /> },
    { key: 'until', label: 'Claims Close', sort: r => r.w.until, render: r => fmtDate(r.w.until) },
    { key: 'stat', label: `${s.season} Season`, render: r => <span class="muted">{keyStat(r.p, s.season)}</span> },
    { key: 'act', label: 'Actions', render: r => (r.w.from === team ? <span class="dim">You waived him</span> : r.w.claims.includes(team) ? (
      <span class="row tight"><Pill kind="good">Claim entered</Pill><button id={`claim-cancel-${r.p.id}`} class="btn sm" onClick={() => act(st => { const w = st.waivers.find(x => x.pid === r.p.id); if (w) w.claims = w.claims.filter(c => c !== team); })}>Withdraw claim</button></span>
    ) : <button id={`claim-${r.p.id}`} class="btn sm primary" onClick={() => report(act(st => claimWaiver(st, r.p.id)), `Claim entered for ${r.p.name}. Claims are awarded on ${fmtDate(r.w.until)}.`)}>Put in a claim</button>) },
  ];
  return (
    <div class="grid cols-3">
      <div class="col-span-2 stack">
        <Panel title={`Players on Waivers (${rows.length})`} flush>
          <Table rows={rows} cols={cols} initialSort="ovr" rowKey={r => r.p.id} empty="Nobody is on waivers today. Players with fewer than four seasons pass through waivers for a day when they are released." />
        </Panel>
        <Panel title="How Waivers Work"><div class="muted">A claimed player joins the active roster of the claiming club with the highest priority, on a minimum contract. You are number <b>{myRank}</b> in the order today. Make sure there is a spot on your active roster before the claim is awarded.</div></Panel>
      </div>
      <Panel title="Waiver Priority Order" right={<span class="small dim">Worst record first</span>} flush>
        <div class="scroll-x"><table class="t plain">
          <thead><tr><th class="r">#</th><th>Team</th><th class="r">Record</th></tr></thead>
          <tbody>{order.map((t, i) => <tr class={t.id === team ? 'sel' : ''}><td class="r">{i + 1}</td><td><TeamLink id={t.id} full /></td><td class="r">{recordStr(t.record)}</td></tr>)}</tbody>
        </table></div>
      </Panel>
    </div>
  );
}
