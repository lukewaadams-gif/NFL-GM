import { useMemo, useState } from 'preact/hooks';
import { useGame, act, go, toast } from '../../store';
import { Panel, Money, Pill, PlayerLink, Table, Rt, Modal, Select, Stepper, Bar, view, type Col } from '../../kit';
import type { GameState, Player, ContractOffer, Negotiation } from '../../../engine/types';
import { capYear, expiringContracts, franchiseTagValue, transitionTagValue, rfaTenderValues, erfaTenderValue, applyTag, fifthYearOptionValue, exerciseFifthYearOption, declineFifthYearOption, restructureOptions, applyRestructure, lastContractYear, playerCapHit, teamCapSummary, type ExpiringContract, type TagKind, type FifthYearOption, type RestructureOptions } from '../../../engine/cap';
import { marketValue, offerSummary, type MarketValue } from '../../../engine/contracts';
import { eventDate } from '../../../engine/calendar';
import { fmtMoney, fmtDate, daysBetween } from '../../../engine/util';
import { OfficeNav, Note, ConfirmButton, version } from './common';

const FA_FULL: Record<string, string> = { UFA: 'Unrestricted free agent: free to sign anywhere', RFA: 'Restricted free agent: a tender gives you the right to match any offer', ERFA: 'Exclusive-rights free agent: if tendered he can only sign with you' };
const TENDER_LABEL: Record<string, string> = { 'rfa-first': 'First-round tender', 'rfa-second': 'Second-round tender', 'rfa-original': 'Original-round tender', 'rfa-rofr': 'Right of first refusal', erfa: 'Exclusive-rights tender' };
interface ExpRow extends ExpiringContract { p: Player; shown: number; sch: number; mv: MarketValue; tag: number; tender: string | null }
interface CoreRow { p: Player; shown: number; sch: number; ends: number; hit: number; mv: MarketValue; neg: boolean }
interface OptRow { p: Player; o: FifthYearOption; hit: number }
interface ResRow { p: Player; r: RestructureOptions }

function build(s: GameState) {
  const cy = capYear(s); const team = s.userTeam;
  const exp: ExpRow[] = expiringContracts(s, team, cy).map(e => { const p = s.players[e.pid]; const v = view(p); const fl = s.flags[`tender_${e.pid}`];
    return { ...e, p, shown: v.ovr, sch: v.schemeOvr, mv: marketValue(s, p, cy + 1), tag: e.faType === 'ERFA' ? 0 : franchiseTagValue(s, p.pos, cy + 1, e.pid), tender: typeof fl === 'string' ? fl : null }; });
  const mine = Object.values(s.players).filter(p => p.team === team && p.contract && p.status !== 'PS');
  const tagged = mine.filter(p => (p.extension?.tag) || (p.contract?.tag && p.contract.signed >= cy));
  const options: OptRow[] = mine.filter(p => p.contract!.fifthYearOption === 'available').map(p => ({ p, o: fifthYearOptionValue(s, p.id), hit: playerCapHit(p, cy) }));
  const baseOf = (p: Player) => p.contract!.years.find(y => y.y === cy && !y.void)?.base ?? 0;
  const restructure: ResRow[] = mine.filter(p => baseOf(p) >= 2).sort((a, b) => baseOf(b) - baseOf(a)).slice(0, 16).map(p => ({ p, r: restructureOptions(s, p.id) })).filter(x => x.r.ok && x.r.options.length > 0);
  const expSet = new Set(exp.map(e => e.pid));
  const core: CoreRow[] = mine.filter(p => !p.extension && (p.holdout || (!expSet.has(p.id) && lastContractYear(p.contract!) <= cy + 1)))
    .map(p => { const v = view(p); return { p, shown: v.ovr, sch: v.schemeOvr, ends: lastContractYear(p.contract!), hit: playerCapHit(p, cy), mv: marketValue(s, p, lastContractYear(p.contract!) + 1), neg: !!s.negotiations[p.id] && !s.negotiations[p.id].closed }; })
    .filter(r => r.p.holdout || r.shown >= 70).sort((a, b) => Number(!!b.p.holdout) - Number(!!a.p.holdout) || b.shown - a.shown).slice(0, 20);
  const next = teamCapSummary(s, team, cy + 1);
  return { cy, exp, tagged, options, restructure, core, next };
}

function RestructureModal({ row, onClose }: { row: ResRow; onClose: () => void }) {
  const { p, r } = row;
  const [vy, setVy] = useState(0);
  const opt = r.options.find(o => o.voidYears === vy) ?? r.options[0];
  const [amt, setAmt] = useState(r.maxConvert);
  const a = Math.min(amt, opt.maxConvert); const per = a / opt.prorationYears; const saved = a - per;
  const [armed, setArmed] = useState(false);
  const doIt = () => { const res = act(s => applyRestructure(s, p.id, a, opt.voidYears)); if (!res.ok) toast(res.reason ?? 'The restructure could not be done.'); else toast(`Restructured ${p.name}: ${fmtMoney(res.capSavedNow, 2)} of cap room created.`); onClose(); };
  return (
    <Modal title={`Restructure ${p.name}`} onClose={onClose}>
      <p style={{ marginTop: 0 }}>A restructure pays part of this year's salary as a bonus instead. {p.first} gets the same money, so he does not need to agree. The bonus is charged in equal slices over the years below, which lowers this year's cap hit and raises the later ones.</p>
      <div class="office-form">
        <label for="restructure-amount">Salary to convert</label>
        <span class="row"><Stepper id="restructure-amount" value={a} min={0.1} max={opt.maxConvert} steps={[1, 0.25]} onChange={v => { setAmt(v); setArmed(false); }} /><span class="dim small">of {fmtMoney(r.base, 2)} base; at most {fmtMoney(opt.maxConvert, 2)} (he must keep the minimum salary)</span></span>
        <label for="restructure-void">Void years to add</label>
        <span class="row"><Select id="restructure-void" value={vy} onChange={v => { setVy(v); setArmed(false); }} options={r.options.map(o => ({ value: o.voidYears, label: `${o.voidYears === 0 ? 'None' : o.voidYears} (spread over ${o.prorationYears} years)` }))} /><span class="dim small">Void years are placeholders that stretch the bonus further; what is left lands as dead money when the contract ends.</span></span>
      </div>
      <table class="t plain" style={{ margin: '10px 0' }}>
        <tbody>
          <tr><td>Cap room created this year</td><td class="r good"><b>+{fmtMoney(saved, 2)}</b></td></tr>
          <tr><td>Added to each of the next {opt.prorationYears - 1} year{opt.prorationYears - 1 === 1 ? '' : 's'} ({Object.keys(opt.addedByYear).join(', ')})</td><td class="r bad">+{fmtMoney(per, 2)} per year</td></tr>
          <tr><td>Dead money if he is released next year</td><td class="r">+{fmtMoney(a - per, 2)}</td></tr>
        </tbody>
      </table>
      <div class="row" style={{ justifyContent: 'flex-end' }}>
        <button id="restructure-cancel" class="btn" onClick={onClose}>Cancel</button>
        {!armed ? <button id="restructure-review" class="btn primary" onClick={() => setArmed(true)}>Restructure</button>
          : <button id="restructure-confirm" class="btn primary" onClick={doIt}>Confirm: convert {fmtMoney(a, 2)} to bonus</button>}
      </div>
      {armed && <Note>This cannot be undone.</Note>}
    </Modal>
  );
}

function Decisions({ e, window, tagUsedBy }: { e: ExpRow; window: { open: boolean; text: string }; tagUsedBy: string | undefined }) {
  const s = useGame(); const cy = capYear(s); const y = cy + 1; const p = e.p;
  const fr = e.faType === 'ERFA' ? 0 : franchiseTagValue(s, p.pos, y, p.id); const tr = e.faType === 'ERFA' ? 0 : transitionTagValue(s, p.pos, y, p.id);
  const tv = e.faType === 'RFA' ? rfaTenderValues(s, y, p.id) : null; const ev = e.faType === 'ERFA' ? erfaTenderValue(s, p.id, y) : 0;
  const tag = (kind: TagKind) => { const r = act(st => applyTag(st, p.id, kind)); toast(r.ok ? `${p.name} tagged: one year, ${fmtMoney(r.value, 2)}, fully guaranteed.` : r.reason ?? 'The tag could not be applied.'); };
  const tender = (kind: string | null) => act(st => { if (kind) st.flags[`tender_${p.id}`] = kind; else delete st.flags[`tender_${p.id}`]; });
  const canTag = window.open && !tagUsedBy && e.faType !== 'ERFA';
  const why = e.faType === 'ERFA' ? 'Exclusive-rights players are tendered, not tagged.' : tagUsedBy ? `You have already used your ${y} tag on ${s.players[tagUsedBy]?.name ?? 'another player'}.` : window.text;
  const draft = p.draft?.round ? `round ${p.draft.round}` : 'undrafted';
  return (
    <Panel title={<span>Decisions: {p.pos} {p.name}</span>} right={<button id={`talk-${p.id}`} class="btn sm primary" onClick={() => go('contract', { id: p.id })}>Talk extension</button>}>
      <div class="office-note" style={{ marginBottom: '6px' }}>{FA_FULL[e.faType]}. The market would pay him about <b>{fmtMoney(e.mv.apy, 2)}</b> a year over {e.mv.years} year{e.mv.years > 1 ? 's' : ''} ({Math.round(e.mv.gtdShare * 100)}% guaranteed).{e.voidDead > 0 && <span class="warn"> If he leaves, {fmtMoney(e.voidDead, 2)} of void-year bonus becomes dead money.</span>}</div>
      {e.faType !== 'ERFA' && <table class="t plain">
        <thead><tr><th>Tag</th><th class="r">One-year salary</th><th>What it does</th><th /></tr></thead>
        <tbody>
          <tr><td>Franchise tag</td><td class="r"><Money v={fr} d={2} /></td><td class="office-wrap small muted">Fully guaranteed. Another club must give up two first-round picks to sign him.</td><td class="r"><ConfirmButton id={`tag-franchise-${p.id}`} label="Use franchise tag" confirm={`Confirm: tag for ${fmtMoney(fr, 2)}`} disabled={!canTag} title={canTag ? undefined : why} onConfirm={() => tag('franchise')} /></td></tr>
          <tr><td>Transition tag</td><td class="r"><Money v={tr} d={2} /></td><td class="office-wrap small muted">Fully guaranteed. You may match any offer he signs, but get nothing if you do not.</td><td class="r"><ConfirmButton id={`tag-transition-${p.id}`} label="Use transition tag" confirm={`Confirm: tag for ${fmtMoney(tr, 2)}`} disabled={!canTag} title={canTag ? undefined : why} onConfirm={() => tag('transition')} /></td></tr>
        </tbody>
      </table>}
      {e.faType !== 'ERFA' && <Note>One tag per club per year, franchise or transition. {canTag ? `The window is open until ${fmtDate(eventDate(s, 'tagDeadline'), false)}.` : why} {fr > e.mv.apy * 1.15 ? `The tag would pay him well above his market value.` : ''}</Note>}
      {tv && <>
        <table class="t plain" style={{ marginTop: '8px' }}>
          <thead><tr><th>Tender</th><th class="r">One-year salary</th><th>If another club signs him and you do not match</th><th /></tr></thead>
          <tbody>
            {([['rfa-first', tv.first, 'You receive a first-round pick.'], ['rfa-second', tv.second, 'You receive a second-round pick.'], ['rfa-original', tv.original, `You receive a pick in the round he was drafted (${draft}).`], ['rfa-rofr', tv.rofr, 'You receive nothing, but you may still match.']] as [string, number, string][]).map(([k, v, txt]) => (
              <tr class={e.tender === k ? 'sel' : ''}><td>{TENDER_LABEL[k]}</td><td class="r"><Money v={v} d={2} /></td><td class="office-wrap small muted">{txt}</td><td class="r">{e.tender === k ? <Pill kind="good">Chosen</Pill> : <button id={`tender-${k}-${p.id}`} class="btn sm" onClick={() => tender(k)}>Choose this tender</button>}</td></tr>
            ))}
          </tbody>
        </table>
      </>}
      {e.faType === 'ERFA' && <div class="row" style={{ marginTop: '4px' }}><span>Exclusive-rights tender: <Money v={ev} d={2} /> for one year, not guaranteed.</span>{e.tender === 'erfa' ? <Pill kind="good">Chosen</Pill> : <button id={`tender-erfa-${p.id}`} class="btn sm" onClick={() => tender('erfa')}>Choose exclusive-rights tender</button>}</div>}
      {e.faType !== 'UFA' && <Note>{e.tender ? <span>The {TENDER_LABEL[e.tender].toLowerCase()} will be made when the league year turns over on {fmtDate(eventDate(s, 'leagueYear'), false)}. <button id={`tender-clear-${p.id}`} class="btn sm" onClick={() => tender(null)}>Withdraw tender choice</button></span> : s.settings.auto.tagsTenders === 'staff' ? 'Your staff handles tenders and will tender him if they rate him worth keeping; a choice made here sets the level.' : `No tender chosen: he becomes a free agent on ${fmtDate(eventDate(s, 'leagueYear'), false)} unless you choose one or extend him.`}</Note>}
    </Panel>
  );
}

export function Contracts() {
  const s = useGame(); const t = s.teams[s.userTeam];
  const d = useMemo(() => build(s), [version()]);
  const { cy, exp } = d;
  const [sel, setSel] = useState<string>('');
  const [res, setRes] = useState<ResRow | null>(null);
  const selRow = exp.find(e => e.pid === sel) ?? exp[0];
  const tagUsedBy = t.tagsUsed?.[String(cy + 1)];
  const opens = eventDate(s, 'tagWindow'), closes = eventDate(s, 'tagDeadline');
  const window = s.date < opens ? { open: false, text: `The tag window opens on ${fmtDate(opens, false)}.` } : s.date > closes ? { open: false, text: `The tag deadline (${fmtDate(closes, false)}) has passed.` } : { open: true, text: '' };
  const talk = (id: string, label = 'Talk extension') => <button id={`ext-${id}`} class="btn sm" onClick={e => { e.stopPropagation(); go('contract', { id }); }}>{label}</button>;
  const pl = (p: Player) => <span><PlayerLink id={p.id} />{p.holdout && <> <Pill kind="bad">Holding out</Pill></>}{p.tradeRequest && <> <Pill kind="warn">Wants a trade</Pill></>}</span>;

  const expCols: Col<ExpRow>[] = [
    { key: 'name', label: 'Player', sort: r => r.p.last, render: r => pl(r.p) },
    { key: 'pos', label: 'Pos', sort: r => r.pos, render: r => r.pos },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.age, render: r => r.age },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => r.shown, render: r => <Rt v={r.shown} /> },
    { key: 'sch', label: 'SCH', align: 'r', title: 'Rating in your scheme', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'hit', label: `${cy} cap hit`, align: 'r', sort: r => r.capHit, render: r => <Money v={r.capHit} d={2} /> },
    { key: 'fa', label: 'Becomes', align: 'c', sort: r => r.faType, render: r => <span title={FA_FULL[r.faType]}><Pill kind={r.faType === 'UFA' ? 'warn' : 'info'}>{r.faType}</Pill></span> },
    { key: 'mv', label: 'Market value', align: 'r', title: 'What the open market would pay per year, and for how long', sort: r => r.mv.apy, render: r => <span><Money v={r.mv.apy} d={2} /> <span class="dim small">× {r.mv.years} yr</span></span> },
    { key: 'tag', label: 'Franchise tag', align: 'r', sort: r => r.tag, render: r => r.tag ? <Money v={r.tag} d={2} /> : <span class="dim">-</span> },
    { key: 'void', label: 'Void dead money', align: 'r', title: 'Dead money that lands if the contract simply runs out', sort: r => r.voidDead, render: r => r.voidDead ? <Money v={r.voidDead} d={2} /> : <span class="dim">-</span> },
    { key: 'plan', label: 'Your plan', render: r => r.tender ? <Pill kind="good">{TENDER_LABEL[r.tender]}</Pill> : s.negotiations[r.pid] && !s.negotiations[r.pid].closed ? <Pill kind="info">In talks</Pill> : <span class="dim">Undecided</span> },
    { key: 'act', label: '', align: 'r', render: r => talk(r.pid) },
  ];
  const optCols: Col<OptRow>[] = [
    { key: 'name', label: 'Player', sort: r => r.p.last, render: r => pl(r.p) },
    { key: 'pos', label: 'Pos', render: r => r.p.pos },
    { key: 'draft', label: 'Drafted', align: 'c', sort: r => r.p.draft?.year ?? 0, render: r => r.p.draft ? `${r.p.draft.year}, pick ${r.p.draft.pick ?? '?'}` : '-' },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => view(r.p).ovr, render: r => <Rt v={view(r.p).ovr} /> },
    { key: 'sch', label: 'SCH', align: 'r', render: r => <Rt v={view(r.p).schemeOvr} /> },
    { key: 'val', label: 'Option salary', align: 'r', sort: r => r.o.value, render: r => <span title={`Tier: ${{ basic: 'basic', playtime: 'playing time', probowl1: 'one Pro Bowl', probowl2: 'two or more Pro Bowls' }[r.o.tier]}`}><Money v={r.o.value} d={2} /> <span class="dim small">for {r.o.year}</span></span> },
    { key: 'state', label: 'Status', render: r => r.o.eligible ? <Pill kind="warn">Decide by {fmtDate(eventDate(s, 'fifthYear'), false)}</Pill> : <span class="office-wrap small muted">{r.o.reason}</span> },
    { key: 'act', label: '', align: 'r', render: r => (
      <span class="row tight" style={{ justifyContent: 'flex-end' }}>
        <ConfirmButton id={`option-exercise-${r.p.id}`} label="Exercise option" confirm={`Confirm: guarantee ${fmtMoney(r.o.value, 2)} for ${r.o.year}`} disabled={!r.o.eligible} title={r.o.eligible ? undefined : r.o.reason} onConfirm={() => { const o = act(st => exerciseFifthYearOption(st, r.p.id)); toast(o.eligible && !o.reason ? `Fifth-year option exercised on ${r.p.name}.` : o.reason ?? 'The option could not be exercised.'); }} />
        <ConfirmButton id={`option-decline-${r.p.id}`} label="Decline option" confirm="Confirm: decline for good" danger disabled={!r.o.eligible} title={r.o.eligible ? undefined : r.o.reason} onConfirm={() => { act(st => declineFifthYearOption(st, r.p.id)); toast(`Fifth-year option on ${r.p.name} declined.`); }} />
      </span>) },
  ];
  const resCols: Col<ResRow>[] = [
    { key: 'name', label: 'Player', sort: r => r.p.last, render: r => pl(r.p) },
    { key: 'pos', label: 'Pos', render: r => r.p.pos },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => r.p.age },
    { key: 'base', label: `${cy} base`, align: 'r', sort: r => r.r.base, render: r => <Money v={r.r.base} d={2} /> },
    { key: 'save', label: 'Cap saved now', align: 'r', title: 'Converting the maximum, with no void years added', sort: r => r.r.options[0].capSavedNow, render: r => <span class="good">+{fmtMoney(r.r.options[0].capSavedNow, 2)}</span> },
    { key: 'cost', label: 'Cost later', align: 'r', sort: r => r.r.options[0].addedPerYear, render: r => <span class="bad">+{fmtMoney(r.r.options[0].addedPerYear, 2)} × {r.r.options[0].prorationYears - 1} yr</span> },
    { key: 'max', label: 'With void years', align: 'r', title: 'Most room you can create by adding void years', sort: r => r.r.options[r.r.options.length - 1].capSavedNow, render: r => { const o = r.r.options[r.r.options.length - 1]; return o.voidYears ? <span>+{fmtMoney(o.capSavedNow, 2)} <span class="dim small">({o.voidYears} void)</span></span> : <span class="dim">-</span>; } },
    { key: 'done', label: '', render: r => r.p.contract?.restructured?.includes(cy) ? <Pill>Already restructured this year</Pill> : null },
    { key: 'act', label: '', align: 'r', render: r => <button id={`restructure-${r.p.id}`} class="btn sm" onClick={() => setRes(r)}>Restructure</button> },
  ];
  const coreCols: Col<CoreRow>[] = [
    { key: 'name', label: 'Player', sort: r => r.p.last, render: r => pl(r.p) },
    { key: 'pos', label: 'Pos', render: r => r.p.pos },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => r.p.age },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => r.shown, render: r => <Rt v={r.shown} /> },
    { key: 'sch', label: 'SCH', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'ends', label: 'Signed through', align: 'c', sort: r => r.ends, render: r => r.ends },
    { key: 'hit', label: `${cy} cap hit`, align: 'r', sort: r => r.hit, render: r => <Money v={r.hit} d={2} /> },
    { key: 'mv', label: 'Market value', align: 'r', sort: r => r.mv.apy, render: r => <span><Money v={r.mv.apy} d={2} /> <span class="dim small">× {r.mv.years} yr</span></span> },
    { key: 'morale', label: 'Morale', sort: r => r.p.morale, render: r => <Bar v={r.p.morale} max={100} /> },
    { key: 'act', label: '', align: 'r', render: r => talk(r.p.id, r.neg ? 'Resume talks' : 'Talk extension') },
  ];
  const offers = s.offers.filter(o => o.team === s.userTeam && o.kind !== 'staff' && (o.status === 'pending' || o.date >= s.date.slice(0, 8))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 25);
  const offerCols: Col<ContractOffer>[] = [
    { key: 'name', label: 'Player', render: o => <PlayerLink id={o.pid} /> },
    { key: 'pos', label: 'Pos', render: o => s.players[o.pid]?.pos ?? '' },
    { key: 'kind', label: 'Type', render: o => ({ fa: 'Free agent', extension: 'Extension', ps: 'Practice squad', staff: 'Staff' }[o.kind]) },
    { key: 'terms', label: 'Offer', align: 'r', sort: o => offerSummary(o.terms).total, render: o => { const m = offerSummary(o.terms); return <span>{m.years} yr, <Money v={m.total} d={2} /> <span class="dim small">({fmtMoney(m.apy, 2)} a year, {fmtMoney(m.guaranteed, 2)} guaranteed)</span></span>; } },
    { key: 'date', label: 'Made', sort: o => o.date, render: o => fmtDate(o.date, false) },
    { key: 'decide', label: 'Answer expected', render: o => o.status !== 'pending' ? <span class="dim">-</span> : s.negotiations[o.pid]?.decisionDate ? fmtDate(s.negotiations[o.pid].decisionDate!, false) : <span class="dim">No date given</span> },
    { key: 'status', label: 'Status', render: o => <Pill kind={o.status === 'accepted' ? 'good' : o.status === 'rejected' ? 'bad' : o.status === 'pending' ? 'info' : undefined}>{o.status === 'pending' ? 'Waiting for an answer' : o.status === 'accepted' ? 'Accepted' : o.status === 'rejected' ? 'Rejected' : 'Withdrawn'}</Pill> },
    { key: 'act', label: '', align: 'r', render: o => s.players[o.pid] ? <button id={`offer-open-${o.id}`} class="btn sm" onClick={() => go('contract', { id: o.pid })}>Open talks</button> : null },
  ];
  const negs = Object.values(s.negotiations).filter(n => !n.ai && !n.closed && (n.team ?? s.userTeam) === s.userTeam && s.players[n.pid]);
  const negCols: Col<Negotiation>[] = [
    { key: 'name', label: 'Player', render: n => <PlayerLink id={n.pid} /> },
    { key: 'pos', label: 'Pos', render: n => s.players[n.pid].pos },
    { key: 'ctx', label: 'Talks about', render: n => ({ extension: 'Extension', fa: 'Free-agent contract', resign: 'Re-signing' } as Record<string, string>)[n.context ?? ''] ?? 'Contract' },
    { key: 'ask', label: 'He asks for', align: 'r', sort: n => offerSummary(n.demand).apy, render: n => n.refusesToTalk ? <span class="bad office-wrap small">{n.refusesToTalk}</span> : (() => { const m = offerSummary(n.demand); return <span>{m.years} yr, <Money v={m.apy} d={2} /> a year</span>; })() },
    { key: 'mood', label: 'Mood', sort: n => n.mood, render: n => <Bar v={n.mood} max={100} /> },
    { key: 'rivals', label: 'Rival interest', render: n => n.interest.length ? <span title={n.interest.map(i => i.team).join(', ')}>{n.interest.length} club{n.interest.length > 1 ? 's' : ''}</span> : <span class="dim">None known</span> },
    { key: 'decide', label: 'Decision date', sort: n => n.decisionDate ?? '9', render: n => n.decisionDate ? fmtDate(n.decisionDate, false) : <span class="dim">Open</span> },
    { key: 'act', label: '', align: 'r', render: n => <button id={`neg-open-${n.pid}`} class="btn sm" onClick={() => go('contract', { id: n.pid })}>Open talks</button> },
  ];
  const KEYS = ['tradeDeadline', 'tagWindow', 'tagDeadline', 'tampering', 'leagueYear', 'fifthYear', 'june1', 'tagExtension', 'cutdown'];
  const WHY: Record<string, string> = { tradeDeadline: 'No trades after this until the new league year.', tagWindow: 'First day you can use the franchise or transition tag.', tagDeadline: 'Last day to tag a player.', tampering: 'Other clubs may start talking to your expiring players.', leagueYear: 'Contracts expire, tenders are made, the new cap applies and free agency opens.', fifthYear: 'Last day to exercise fifth-year options on first-round picks.', june1: 'Releases from now on split their dead money over two years.', tagExtension: 'Last day to sign a tagged player to a long-term deal.', cutdown: 'Rosters must be at 53; every contract counts against the cap from Week 1.' };
  const dates = s.calendar.filter(c => KEYS.includes(c.key));

  return (
    <div class="stack">
      <OfficeNav here="contracts" links={['salaries', 'finances']} />
      <div class="grid cols-3">
        <div class="col-span-2 stack">
          <Panel title={`Expiring Contracts (end of the ${cy} league year)`} flush right={<span class="small muted">Click a row to see tags and tenders</span>}>
            <Table rows={exp} cols={expCols} initialSort="ovr" rowKey={r => r.pid} onRow={r => setSel(r.pid)} selected={r => r.pid === selRow?.pid} maxHeight={380} empty="No contracts expire this year." />
          </Panel>
        </div>
        <div class="stack">
          {selRow ? <Decisions key={selRow.pid} e={selRow} window={window} tagUsedBy={tagUsedBy} /> : <Panel title="Decisions"><div class="dim">Nobody's contract is running out.</div></Panel>}
          {(d.tagged.length > 0 || tagUsedBy) && <Panel title="Tags and Tenders in Place">
            {d.tagged.map(p => { const c = (p.extension?.tag ? p.extension : p.contract)!; return <div class="row" style={{ justifyContent: 'space-between' }}><span><PlayerLink id={p.id} /> <span class="dim">{p.pos}</span></span><span><Pill kind="info">{c.tag === 'franchise' ? 'Franchise tag' : c.tag === 'transition' ? 'Transition tag' : c.tag === 'rfa' ? 'Restricted tender' : 'Exclusive-rights tender'}</Pill> <Money v={c.apy} d={2} /> in {c.years[0]?.y} {talk(p.id, 'Talk long-term deal')}</span></div>; })}
            <Note>A tagged player can still sign a long-term deal until {fmtDate(eventDate(s, 'tagExtension'), false)}.</Note>
          </Panel>}
        </div>
      </div>

      <div class="grid cols-2">
        <Panel title="Fifth-Year Options" flush>
          <Table rows={d.options} cols={optCols} initialSort="val" rowKey={r => r.p.id} empty="No first-round pick on your roster has an open fifth-year option." />
          <div style={{ padding: '6px 10px' }}><Note>First-round picks sign four-year contracts. After the third season you may add a fifth year at a fixed, fully guaranteed salary that depends on position, playing time and Pro Bowls. Declining makes him a free agent a year sooner.</Note></div>
        </Panel>
        <Panel title="Restructure Candidates" flush right={<span class="small muted">{d.next.year} room now: <Money v={d.next.space} sign /></span>}>
          <Table rows={d.restructure} cols={resCols} initialSort="save" rowKey={r => r.p.id} empty="No contract has enough base salary to be worth restructuring (rookie deals, tags and tenders cannot be restructured)." />
          <div style={{ padding: '6px 10px' }}><Note>A restructure creates room this year by pushing the charge into later years. The player is paid the same, so he always agrees.</Note></div>
        </Panel>
      </div>

      <Panel title="Core Players to Extend, and Holdouts" flush>
        <Table rows={d.core} cols={coreCols} rowKey={r => r.p.id} empty="None of your better players is within two years of free agency, and nobody is holding out." />
        <div style={{ padding: '6px 10px' }}><Note>Your better players whose contracts end within two years. Extending early usually costs less than waiting for the open market. A player holding out will not play until he has a new deal or backs down.</Note></div>
      </Panel>

      <div class="grid cols-2">
        <Panel title="Your Contract Offers" flush><Table rows={offers} cols={offerCols} rowKey={o => o.id} empty="You have no contract offers out." /></Panel>
        <Panel title="Open Negotiations" flush><Table rows={negs} cols={negCols} rowKey={n => n.pid} empty="You are not in talks with anyone. Start from a player's row above or from the Free Agents page." /></Panel>
      </div>

      <Panel title="Key Dates" flush>
        <div class="scroll-x">
          <table class="t plain">
            <thead><tr><th>Date</th><th>Event</th><th class="r">When</th><th>What it means for contracts</th></tr></thead>
            <tbody>
              {dates.map(c => { const n = daysBetween(s.date, c.date); return <tr class={n < 0 ? 'dim' : ''}><td>{fmtDate(c.date)}</td><td>{c.label} {c.deadline && n >= 0 && <Pill kind={n <= 14 ? 'warn' : undefined}>Deadline</Pill>}</td><td class="r">{n < 0 ? 'Passed' : n === 0 ? 'Today' : `In ${n} day${n === 1 ? '' : 's'}`}</td><td class="office-wrap small muted">{WHY[c.key]}</td></tr>; })}
            </tbody>
          </table>
        </div>
      </Panel>
      {res && <RestructureModal row={res} onClose={() => setRes(null)} />}
    </div>
  );
}
