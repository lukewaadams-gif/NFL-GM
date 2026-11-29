import { useMemo, useState } from 'preact/hooks';
import { useGame } from '../../store';
import { Panel, Money, Pill, PlayerLink, Select, posRank } from '../../kit';
import type { Contract, GameState, Player } from '../../../engine/types';
import { capYear, capHitBreakdown, cashPaid, teamCapSummary, isTop51Period, capProblems, expiringContracts, playerFreeAgentType, lastContractYear, releaseImpact, june1DesignationsLeft, afterJune1, type ReleaseImpact } from '../../../engine/cap';
import { pendingOfferCap } from '../../../engine/contracts';
import { fmtMoney } from '../../../engine/util';
import { OfficeNav, Note, Seg, version } from './common';

interface Cell { hit: number; cash: number; base: number; bonus: number; other: number; void: boolean; none: boolean }
interface Row { p: Player; cells: Cell[]; last: number; fa: string; expiring: boolean }
const N = 5;
const STATUS: Record<string, string> = { PS: 'Practice squad', IR: 'Injured reserve', PUP: 'Unable to perform list', SUSP: 'Suspended' };

function cellOf(p: Player, y: number, simple: boolean): Cell {
  const out: Cell = { hit: 0, cash: 0, base: 0, bonus: 0, other: 0, void: false, none: true };
  for (const [c, scheduled] of [[p.contract, !!p.extension], [p.extension, false]] as [Contract | undefined, boolean][]) {
    if (!c || !c.years.some(x => x.y === y)) continue;
    const b = capHitBreakdown(c, y, { scheduled, simple });
    out.none = false; out.hit += b.total; out.base += b.base; out.bonus += b.proration + b.option + b.voidAccel; out.other += b.roster + b.workout + b.incentives - b.vsbCredit;
    if (b.void) out.void = true;
    out.cash += cashPaid(c, y);
  }
  return out;
}
function build(s: GameState, cy: number) {
  const simple = !s.settings.fullCapRules;
  const exp = new Set(expiringContracts(s, s.userTeam, cy).map(e => e.pid));
  const rows: Row[] = [];
  for (const p of Object.values(s.players)) {
    if (p.team !== s.userTeam || (!p.contract && !p.extension) || !['A', 'PS', 'IR', 'PUP', 'SUSP'].includes(p.status)) continue;
    const last = Math.max(p.contract ? lastContractYear(p.contract) : 0, p.extension ? lastContractYear(p.extension) : 0);
    rows.push({ p, cells: Array.from({ length: N }, (_, i) => cellOf(p, cy + i, simple)), last, fa: playerFreeAgentType(s, p.id), expiring: exp.has(p.id) });
  }
  const sums = Array.from({ length: N }, (_, i) => teamCapSummary(s, s.userTeam, cy + i));
  return { rows, sums };
}

function Explainer() {
  const s = useGame(); const t = s.teams[s.userTeam]; const cy = capYear(s);
  const d = useMemo(() => ({ cs: teamCapSummary(s, t.id), problems: capProblems(s, t.id), pending: pendingOfferCap(s, t.id), all: teamCapSummary(s, t.id, cy, { top51: false }) }), [version()]);
  const { cs, problems, pending, all } = d;
  const top51 = isTop51Period(s, cy);
  const m = (v: number, dgt = 1) => <b>{v < 0 ? '-' : ''}{fmtMoney(Math.abs(v), dgt)}</b>;
  const players = cs.activeCommit + cs.outside51Proration + cs.practiceSquad;
  const after = cs.space - pending;
  const L = (k: string, v: number, e: string, cls = '', sign = false) => [<div class={`k ${cls}`}>{k}</div>, <div class={`v ${cls.includes('tot') ? 'tot' : ''}`}><Money v={v} d={2} sign={sign} /></div>, <div class={`e ${cls.includes('tot') ? 'tot' : ''}`}>{e}</div>];
  return (
    <Panel title={`Your ${cy} Salary Cap in Plain Language`} right={<Pill kind={cs.space < 0 ? 'bad' : cs.space < 5 ? 'warn' : 'good'}>{cs.space < 0 ? 'Over the cap' : `${fmtMoney(cs.space)} of room`}</Pill>}>
      <p class="office-capline" id="cap-explainer" style={{ margin: '2px 0 0' }}>
        Your cap this year is {m(cs.limit)} (league cap {m(cs.cap)} + rollover {m(cs.rollover)} {cs.adjustments < 0 ? '−' : '+'} adjustments {m(Math.abs(cs.adjustments))}).
        You have committed {m(cs.commitments)}: {m(players)} in player cap charges and {m(cs.deadMoney)} in dead money.
        That leaves <span class={cs.space < 0 ? 'bad' : 'good'}>{m(cs.space)}</span> {cs.space < 0 ? 'over the limit' : 'of room'}.
        {pending > 0 && <span> Offers you have out would use {m(pending)} of it, leaving {m(after)} if they are all accepted.</span>}
      </p>
      <div class="office-eq">
        <div class="box"><div class="n">{fmtMoney(cs.cap)}</div><div class="l">League cap</div></div><span class="op">+</span>
        <div class="box"><div class="n">{fmtMoney(cs.rollover)}</div><div class="l">Rollover</div></div><span class="op">+</span>
        <div class="box"><div class="n">{fmtMoney(cs.adjustments)}</div><div class="l">Adjustments</div></div><span class="op">=</span>
        <div class="box total"><div class="n">{fmtMoney(cs.limit)}</div><div class="l">Your cap</div></div><span class="op">−</span>
        <div class="box"><div class="n">{fmtMoney(players)}</div><div class="l">Player charges</div></div><span class="op">−</span>
        <div class="box"><div class="n">{fmtMoney(cs.deadMoney)}</div><div class="l">Dead money</div></div><span class="op">=</span>
        <div class="box total"><div class={`n ${cs.space < 0 ? 'bad' : 'good'}`}>{cs.space < 0 ? '-' : ''}{fmtMoney(Math.abs(cs.space))}</div><div class="l">Room</div></div>
      </div>
      <div class="speech small" style={{ margin: '8px 0' }}>
        {!s.settings.fullCapRules ? 'Simple cap rules are on: every contract counts in full all year.'
          : top51 ? `The offseason "top 51" rule is in force: until Week 1 only your 51 most expensive contracts count in full, and the others count only their bonus share. With every contract counted you would have ${fmtMoney(all.space)} of room, which is the number that matters once the season starts.`
          : `The offseason "top 51" rule is not in force: during the season every contract counts, including injured reserve and the practice squad. It returns when the new league year opens on March 10, when only the 51 most expensive contracts count until Week 1.`}
      </div>
      {problems.length > 0 && <div style={{ marginBottom: '8px' }}>{problems.map(p => <div class="bad" style={{ marginBottom: '2px' }}>⚠ {p}</div>)}</div>}
      {!problems.length && <div class="good small" style={{ marginBottom: '8px' }}>No cap problems: you are under the limit this year and next, and inside the owner's cash budget.</div>}
      <div class="office-ledger">
        {L('League cap', cs.cap, 'The same limit for all 32 clubs, set by the league each year from its revenue.')}
        {L('Rollover', cs.rollover, 'Cap room you did not use last year. It carries forward and raises your limit this year.', 'sub')}
        {L('Adjustments', cs.adjustments, 'League credits and charges, such as incentives earned or not earned last year.', 'sub', true)}
        {L('Your cap', cs.limit, 'League cap plus rollover plus adjustments: the most your charges may add up to.', 'tot')}
        {L(top51 ? 'Top 51 contracts' : 'Active roster and reserves', cs.activeCommit, top51 ? `The cap charges of your 51 most expensive contracts (you have ${cs.rosterCount} signed). A new signing only costs the difference to the 51st contract, currently ${fmtMoney(cs.cutoff51, 2)}.` : `The cap charges of the ${cs.rosterCount} players on the roster and reserve lists. A charge is this year's salary and bonuses plus this year's slice of the signing bonus.`)}
        {top51 && L('Bonus share of the rest', cs.outside51Proration, 'Players outside the top 51 still count the yearly slice of their signing bonus (proration).', 'sub')}
        {L('of which on reserve lists', cs.injuredReserve, 'Already included above: players on injured reserve or other reserve lists still count against the cap.', 'sub')}
        {L('Practice squad', cs.practiceSquad, 'Weekly pay of practice squad players. It counts in season.', 'sub')}
        {L('Dead money', cs.deadMoney, 'Charges for players who are no longer here. When a player is released or traded, the bonus money already paid but not yet counted lands on the cap at once.')}
        {cs.voidCharges > 0 && L('of which void-year charges', cs.voidCharges, 'Bonus slices that were pushed into dummy "void" years; they come due when the real contract ends.', 'sub')}
        {L('Total committed', cs.commitments, 'Everything charged against your cap this year.', 'tot')}
        {L('Room', cs.space, 'Your cap minus what is committed. Unused room rolls over to next year.', 'tot', true)}
        {L('Held by pending offers', pending, 'The first-year cap charge of offers you have made that are still unanswered. Treat it as spent.', 'sub')}
        {L('Player cash this year', cs.cash, `Cash actually paid, with bonuses counted in full when paid. The owner's budget is ${fmtMoney(t.finance.cashBudget)}.`)}
      </div>
      <div class="grid cols-3" style={{ marginTop: '10px' }}>
        <Note><b>Proration.</b> A signing bonus is paid at once but charged to the cap in equal slices over the contract, for at most five years. The slice is the "bonus" figure under each cap hit in the grid.</Note>
        <Note><b>Dead money.</b> If a player leaves, the slices not yet charged all come due. That is why releasing a player with a large bonus can cost room instead of saving it.</Note>
        <Note><b>Restructure.</b> Turning salary into bonus lowers this year's charge and adds the same money to later years. It makes room now and trouble later.</Note>
      </div>
    </Panel>
  );
}

function ImpactCol({ title, r, note }: { title: string; r: ReleaseImpact; note?: string }) {
  return (
    <div>
      <div class="bold" style={{ marginBottom: '4px' }}>{title}</div>
      <table class="t plain">
        <tbody>
          <tr><td>Dead money this year</td><td class="r"><Money v={r.deadNow} d={2} /></td></tr>
          <tr><td>Dead money next year</td><td class="r"><Money v={r.deadNext} d={2} /></td></tr>
          <tr><td><b>Cap room gained this year</b></td><td class="r"><b><Money v={r.savingsNow} d={2} sign /></b></td></tr>
          <tr><td>Cap room gained next year</td><td class="r"><Money v={r.savingsNext} d={2} sign /></td></tr>
          <tr><td>Cash no longer owed</td><td class="r"><Money v={r.cashSaved} d={2} /></td></tr>
        </tbody>
      </table>
      {note && <div class="office-note" style={{ marginTop: '4px' }}>{note}</div>}
    </div>
  );
}
function WhatIf({ rows }: { rows: Row[] }) {
  const s = useGame();
  const list = useMemo(() => rows.filter(r => r.p.contract).slice().sort((a, b) => b.cells[0].hit - a.cells[0].hit), [rows]);
  const [pid, setPid] = useState('');
  const p = s.players[pid]?.team === s.userTeam ? s.players[pid] : undefined;
  const pre = p ? releaseImpact(s, p.id) : null; const post = p ? releaseImpact(s, p.id, { postJune1: true }) : null;
  const left = june1DesignationsLeft(s, s.userTeam); const auto = afterJune1(s);
  return (
    <Panel title="What If I Release…" right={<Select id="whatif-player" value={pid} onChange={setPid} options={[{ value: '', label: 'Pick a player' }, ...list.map(r => ({ value: r.p.id, label: `${r.p.pos} ${r.p.name} (${fmtMoney(r.cells[0].hit)})` }))]} />}>
      {!p || !pre || !post ? <div class="dim">Pick a player to see what releasing him would do to your cap, both as a standard release and with a post-June 1 designation. Nothing happens until you release him from his player page.</div>
        : !pre.ok ? <div class="warn">{pre.reason}</div>
        : <div>
            <div class="row" style={{ marginBottom: '8px' }}><PlayerLink id={p.id} /> <span class="muted">{p.pos}, age {p.age}. On the roster he counts <Money v={pre.capHitBefore} d={2} /> this year and <Money v={pre.nextHitBefore} d={2} /> next year.</span></div>
            <div class="grid cols-2">
              <ImpactCol title={auto ? 'Release today (after June 1)' : 'Standard release (before June 1)'} r={pre} note={auto ? 'After June 1 every release is split automatically: only this year\'s bonus slice counts now, the rest next year.' : `All remaining bonus slices (${fmtMoney(pre.parts.proration + pre.parts.futureProration, 2)}) and guaranteed salary (${fmtMoney(pre.parts.salaryNow + pre.parts.futureGuarantees, 2)}) hit this year's cap at once.`} />
              <ImpactCol title="Post-June 1 designation" r={post} note={auto ? 'Same as a release today.' : post.postJune1 ? `Only this year's slice counts now; ${fmtMoney(post.deadNext, 2)} moves to next year. His full charge stays on your cap until June 2, so the room arrives late. You have ${left} of 2 designations left.` : post.reason ?? 'A designation changes nothing for this contract: there is no later year to push money into.'} />
            </div>
            <Note>{pre.savingsNow < 0 ? 'Releasing him now costs cap room this year: his dead money is larger than his cap charge.' : `Releasing him frees ${fmtMoney(pre.savingsNow, 2)} this year.`} Dead money is bonus already paid; you cannot get it back, only choose when it counts.</Note>
          </div>}
    </Panel>
  );
}

export function Salaries() {
  const s = useGame(); const t = s.teams[s.userTeam]; const cy = capYear(s);
  const { rows, sums } = useMemo(() => build(s, cy), [version()]);
  const [mode, setMode] = useState<'hit' | 'cash'>('hit');
  const [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: 'y0', desc: true });
  const val = (c: Cell) => (mode === 'hit' ? c.hit : c.cash);
  const sorted = useMemo(() => {
    const f = (r: Row): number | string => sort.key === 'name' ? r.p.last : sort.key === 'pos' ? posRank(r.p.pos) : sort.key === 'age' ? r.p.age : sort.key === 'end' ? r.last : val(r.cells[Number(sort.key.slice(1))]);
    return rows.slice().sort((a, b) => { const x = f(a), y = f(b); const r = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number); return sort.desc ? -r : r; });
  }, [rows, sort, mode]);
  const th = (key: string, label: string, cls = '', title?: string) => <th class={`sortable ${cls}`} title={title} onClick={() => setSort(o => ({ key, desc: o.key === key ? !o.desc : key !== 'name' && key !== 'pos' }))}>{label}{sort.key === key ? (sort.desc ? ' ▾' : ' ▴') : ''}</th>;
  const years = Array.from({ length: N }, (_, i) => cy + i);
  const total = (i: number) => rows.reduce((a, r) => a + val(r.cells[i]), 0);
  const cell = (r: Row, i: number) => {
    const c = r.cells[i]; const y = cy + i;
    if (c.none) return <td class="office-cell gone">{y === r.last + 1 ? <span title={`Contract ends after ${r.last}: ${r.fa === 'UFA' ? 'unrestricted free agent' : r.fa === 'RFA' ? 'restricted free agent' : 'exclusive-rights free agent'}`}>{r.fa}</span> : ''}</td>;
    const tip = `${y}: base ${fmtMoney(c.base, 2)}, bonus proration ${fmtMoney(c.bonus, 2)}${c.other ? `, other bonuses ${fmtMoney(c.other, 2)}` : ''}; cash paid ${fmtMoney(c.cash, 2)}${c.void ? '. Void year: no salary, only leftover bonus that lands as dead money when the deal ends' : ''}`;
    return (
      <td class={`r office-cell ${c.void ? 'void' : ''}`} title={tip}>
        <Money v={val(c)} d={2} />{c.void && <span class="small"> void</span>}
        <span class="sub">{mode === 'hit' ? (c.void ? 'bonus only' : `${fmtMoney(c.base, 1)} / ${fmtMoney(c.bonus, 1)}`) : `cap ${fmtMoney(c.hit, 1)}`}</span>
      </td>
    );
  };
  const dead = (y: number) => t.deadMoney?.[String(y)] ?? 0;
  return (
    <div class="stack">
      <OfficeNav here="salaries" links={['contracts', 'finances', 'accounting']} />
      <Explainer />
      <Panel title={`Payroll, ${cy} to ${cy + N - 1}`} flush right={<span class="row"><span class="small muted">{mode === 'hit' ? 'Cap hit, with base salary / bonus proration underneath' : 'Cash paid, with the cap hit underneath'}</span><Seg id="payroll-mode" value={mode} onChange={setMode} options={[{ value: 'hit', label: 'Cap hit' }, { value: 'cash', label: 'Cash' }]} /></span>}>
        <div class="scroll-x" style={{ maxHeight: '640px', overflowY: 'auto' }}>
          <table class="t" id="payroll-grid">
            <thead><tr>{th('name', 'Player')}{th('pos', 'Pos')}{th('age', 'Age', 'r')}{th('end', 'Signed through', 'c')}{years.map((y, i) => th(`y${i}`, String(y), 'r', i === 0 ? 'This league year' : undefined))}</tr></thead>
            <tbody>
              {mode === 'hit' ? <>
                <tr class="office-total"><td colSpan={4}>All {rows.length} contracts</td>{years.map((_, i) => <td class="r"><Money v={total(i)} d={2} /></td>)}</tr>
                <tr class="office-sub"><td colSpan={4} title="Charges for players no longer on the roster (team dead money plus void-year charges)">Dead money</td>{years.map((y, i) => <td class="r" title={`Booked ${fmtMoney(dead(y), 2)}${sums[i].voidCharges ? ` + void-year charges ${fmtMoney(sums[i].voidCharges, 2)}` : ''}`}><Money v={sums[i].deadMoney} d={2} /></td>)}</tr>
                <tr class="office-sub"><td colSpan={4} title="What the league counts: in the offseason and for future years only the 51 largest contracts count in full">Counted against the cap{sums.some(x => x.top51) ? ' (top 51 where it applies)' : ''}</td>{years.map((_, i) => <td class="r"><Money v={sums[i].commitments} d={2} />{sums[i].top51 && <span class="sub dim small"> top 51</span>}</td>)}</tr>
                <tr class="office-sub"><td colSpan={4}>Cap limit (league cap{sums[0].rollover ? ' + rollover' : ''})</td>{years.map((y, i) => <td class="r" title={s.capByYear[String(y)] ? `League cap ${fmtMoney(s.capByYear[String(y)], 1)}` : 'Projected league cap'}><Money v={sums[i].limit} d={2} /></td>)}</tr>
                <tr class="office-total"><td colSpan={4}>Room</td>{years.map((_, i) => <td class="r"><Money v={sums[i].space} d={2} sign /></td>)}</tr>
              </> : <>
                <tr class="office-total"><td colSpan={4}>Cash owed to {rows.length} players</td>{years.map((_, i) => <td class="r"><Money v={total(i)} d={2} /></td>)}</tr>
                <tr class="office-sub"><td colSpan={4}>Owner's cash budget</td><td class="r"><Money v={t.finance.cashBudget} d={2} /></td>{years.slice(1).map(() => <td class="r dim">not set</td>)}</tr>
                <tr class="office-total"><td colSpan={4}>Under / over budget</td><td class="r"><Money v={t.finance.cashBudget - total(0)} d={2} sign /></td>{years.slice(1).map(() => <td class="r dim">-</td>)}</tr>
              </>}
              {sorted.map(r => (
                <tr>
                  <td><PlayerLink id={r.p.id} /> {STATUS[r.p.status] && <span class="dim small" title={STATUS[r.p.status]}>{r.p.status}</span>} {r.p.contract?.tag && <Pill kind="info">{r.p.contract.tag === 'franchise' ? 'Franchise tag' : r.p.contract.tag === 'transition' ? 'Transition tag' : 'Tender'}</Pill>}</td>
                  <td>{r.p.pos}</td><td class="r">{r.p.age}</td>
                  <td class="c">{r.last} {r.expiring && <Pill kind="warn">Expiring: {r.fa}</Pill>}{r.p.extension && <Pill kind="good">Extended</Pill>}</td>
                  {years.map((_, i) => cell(r, i))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Note>Click a year to sort by it. Hover a cell for the full breakdown. Amber cells are void years: placeholders with no salary that only carry leftover bonus. The letters after a contract's last year show how the player reaches free agency: UFA unrestricted, RFA restricted (you can tender him), ERFA exclusive rights (he can only sign with you if tendered).</Note>
      <WhatIf rows={rows} />
    </div>
  );
}
