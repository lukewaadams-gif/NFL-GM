import { useMemo, useState } from 'preact/hooks';
import type { GameState, OfferTerms, Player } from '../../../engine/types';
import { act, go, store, toast, useGame } from '../../store';
import { Panel, Rt, Bar, Money, Pill, KV, PlayerLink, TeamLink, Stepper, Table, view, type Col } from '../../kit';
import { fmtDate, fmtHt, fmtMoney } from '../../../engine/util';
import { capYear, capHit, cashPaid, contractFromOffer, teamCapSummary, capRoomAfter, lastContractYear, playerFreeAgentType, franchiseTagValue, transitionTagValue, rfaTenderValues, erfaTenderValue, applyTag, minimumSalary, type TagKind } from '../../../engine/cap';
import { openNegotiation, offerSummary, validateTerms, submitOffer, meetDemand, pendingOfferCapDetail, offerStartYear, type NegContext } from '../../../engine/contracts';
import { MORALE_LABEL } from '../../../engine/morale';
import { tx } from '../../../engine/inbox';
import { Big, Tabs, contractLine, report, STATUS_LABEL } from './common';
import { RatingsPanel, PersonalityPanel, ReportPanel } from './ratings';

const clone = (t: OfferTerms): OfferTerms => ({ ...t, salaries: t.salaries.slice(0, t.years), rosterBonus: Array.from({ length: t.years }, (_, i) => t.rosterBonus?.[i] ?? 0) });
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const MOOD = (m: number) => (m >= 80 ? 'Eager to sign' : m >= 62 ? 'Friendly' : m >= 45 ? 'Businesslike' : m >= 28 ? 'Irritated' : m > 5 ? 'Close to walking away' : 'Talks broken off');

function Face({ mood }: { mood: number }) {
  const c = mood >= 62 ? 'var(--good)' : mood >= 45 ? 'var(--warn)' : 'var(--bad)'; const k = (mood - 50) / 50 * 9;
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" role="img" aria-label={`Mood: ${MOOD(mood)}`}>
      <circle cx="23" cy="23" r="20" fill="none" stroke={c} stroke-width="2.5" />
      <circle cx="16" cy="18" r="2.4" fill={c} /><circle cx="30" cy="18" r="2.4" fill={c} />
      <path d={`M14 ${30 - k * 0.3} Q23 ${30 + k} 32 ${30 - k * 0.3}`} fill="none" stroke={c} stroke-width="2.5" stroke-linecap="round" />
    </svg>
  );
}
function Diff({ a, b }: { a: number; b: number }) {
  if (Math.abs(a - b) < 0.005) return <span class="dim small">(you match it)</span>;
  return <span class={a > b ? 'good small' : 'bad small'}>(you are {fmtMoney(Math.abs(a - b), 2)} {a > b ? 'over' : 'under'})</span>;
}
function contextFor(s: GameState, p: Player): NegContext {
  if (p.team === s.userTeam && p.contract) return lastContractYear(p.contract) > capYear(s) ? 'extension' : 'resign';
  return 'fa';
}
const CONTEXT_LABEL: Record<string, string> = { extension: 'Contract extension', resign: 'Re-signing an expiring contract', fa: 'Free agent contract' };

export function ContractScreen({ id }: { id: string }) {
  const s = useGame(); const pid = String(id); const p = s.players[pid]; const cy = capYear(s);
  const waived = s.waivers.some(w => w.pid === pid);
  const elsewhere = !!p && !!p.team && p.team !== s.userTeam && p.status !== 'FA' && !!p.contract && lastContractYear(p.contract) >= cy;
  const blocked = !p ? 'No player was found with this id.' : p.status === 'RET' ? `${p.name} has retired.` : waived ? `${p.name} is on waivers. Put in a claim on the waiver wire; he can negotiate once he clears.` : elsewhere ? `${p.name} is under contract with ${s.teams[p.team!].name}. Propose a trade to get him.` : null;
  // Open (or refresh) the talks once when the screen is entered.
  useState(() => { if (!blocked && p) openNegotiation(s, pid, contextFor(s, p)); return 0; });
  const neg = s.negotiations[pid];
  const [terms, setTerms] = useState<OfferTerms | null>(() => (neg && !blocked ? clone(neg.demand) : null));
  const [tab, setTab] = useState<'offer' | 'report' | 'history'>('offer');
  const ver = store.version; const team = s.userTeam;
  const caps = useMemo(() => (blocked ? null : { now: teamCapSummary(s, team, cy), next: teamCapSummary(s, team, cy + 1) }), [ver, blocked]);
  if (blocked || !p || !neg || !terms || !caps) return (
    <Panel title="Contract Talks"><div class="row"><span>{blocked ?? 'Talks could not be opened.'}</span>
      {p && <button id="ct-back" class="btn" onClick={() => go('player', { id: pid })}>Open his player page</button>}
      {elsewhere && <button id="ct-trade" class="btn primary" onClick={() => go('trade', { pid })}>Propose trade</button>}
      {waived && <button id="ct-waivers" class="btn primary" onClick={() => go('waivers')}>Go to the waiver wire</button>}
    </div></Panel>
  );
  const v = view(p); const own = p.team === team; const context = (neg.context as NegContext) ?? contextFor(s, p);
  const closed = neg.closed; const refuses = neg.refusesToTalk; const holdout = neg.refusalKind === 'holdout';
  const startYear = offerStartYear(s, p, team); const exp = p.exp + Math.max(0, startYear - s.season);
  const sum = offerSummary(terms); const dem = offerSummary(neg.demand);
  const contract = contractFromOffer(terms, startYear, exp); const hit = capHit(contract, startYear);
  const invalid = validateTerms(terms, exp, startYear);
  const pend = pendingOfferCapDetail(s, team); const heldAll = (y: number) => r3(pend.reduce((a, x) => a + (x.year === y ? x.capHit : 0), 0));
  const heldOthers = r3(pend.reduce((a, x) => a + (x.year === startYear && x.pid !== pid ? x.capHit : 0), 0));
  const startSum = startYear === cy ? caps.now : startYear === cy + 1 ? caps.next : teamCapSummary(s, team, startYear);
  const roomAfter = r3(capRoomAfter(s, team, hit, startYear, startSum) - heldOthers);
  const myOffer = s.offers.find(o => o.pid === pid && o.team === team && o.status === 'pending');
  const rivals = s.offers.filter(o => o.pid === pid && o.team !== team && o.status === 'pending');
  const last = neg.history[neg.history.length - 1]; const lastAgent = [...neg.history].reverse().find(h => h.who === 'agent');
  const fin = s.teams[team].finance;

  const set = (patch: Partial<OfferTerms>) => setTerms(t => ({ ...t!, ...patch }));
  const setYears = (n: number) => setTerms(t => {
    const sal = Array.from({ length: n }, (_, i) => t!.salaries[i] ?? r3(Math.max((t!.salaries[t!.salaries.length - 1] ?? 1) * 1.05, minimumSalary(exp + i, startYear + i))));
    return { ...t!, years: n, salaries: sal, rosterBonus: Array.from({ length: n }, (_, i) => t!.rosterBonus[i] ?? 0), gtdYears: Math.min(t!.gtdYears, n), voidYears: Math.min(t!.voidYears, Math.max(0, 5 - n)) };
  });
  const setAt = (key: 'salaries' | 'rosterBonus', i: number, val: number) => setTerms(t => { const a = t![key].slice(); a[i] = val; return { ...t!, [key]: a }; });
  const submit = () => {
    const r = act(st => submitOffer(st, pid, clone(terms)));
    if (!r.ok) { toast(r.reason ?? 'The offer could not be submitted.'); return; }
    if (r.offer?.status === 'rejected') toast('The agent rejected the offer out of hand.'); else toast(r.decisionDate ? `Offer submitted. He will answer by ${fmtDate(r.decisionDate)}.` : 'Offer submitted.');
  };
  const meet = () => {
    const r = act(st => meetDemand(st, pid));
    if (!r.ok) { toast(r.reason ?? 'The offer could not be submitted.'); return; }
    setTerms(clone(s.negotiations[pid].demand));
    toast(r.signed ? `${p.name} signs.` : r.decisionDate ? `You met his demand, but another club is in the picture. He will answer by ${fmtDate(r.decisionDate)}.` : 'Offer submitted.');
  };
  const withdraw = () => act(st => { for (const o of st.offers) if (o.pid === pid && o.team === team && o.status === 'pending') o.status = 'withdrawn'; st.negotiations[pid]?.history.push({ date: st.date, who: 'you', text: 'Offer withdrawn.' }); });

  const histCols: Col<typeof neg.history[number]>[] = [
    { key: 'date', label: 'Date', render: h => fmtDate(h.date, false) },
    { key: 'who', label: 'From', render: h => (h.who === 'you' ? <b>You</b> : 'Agent') },
    { key: 'text', label: 'Message', render: h => <span style={{ whiteSpace: 'normal' }}>{h.text}</span> },
    { key: 'terms', label: 'Terms', render: h => { if (!h.terms) return ''; const x = offerSummary(h.terms); return <span class="num">{x.years} yr, {fmtMoney(x.total)} ({fmtMoney(x.apy)} a year, {fmtMoney(x.guaranteed)} guaranteed)</span>; } },
  ];

  return (
    <div>
      <div class="team-head">
        <div>
          <h2>Contract Talks: {p.name}</h2>
          <div class="muted">{p.pos} · Age {Math.floor(p.age)} · {p.team ? <TeamLink id={p.team} full /> : 'Free agent'} · <Pill kind="info">{CONTEXT_LABEL[context]}</Pill> · new deal would start in {startYear}</div>
        </div>
        <div class="team-big"><Big label="Overall"><Rt v={v.ovr} /></Big><Big label="Scheme"><Rt v={v.schemeOvr} /></Big><Big label="Potential"><Rt v={v.pot} /></Big></div>
      </div>
      <div class="team-offer">
        <div class="stack">
          {own && context === 'resign' && <Tags p={p} />}
          <Panel title="Personal Details">
            <KV rows={[
              ['Player', <PlayerLink id={pid} />], ['Position', p.pos], ['Age', Math.floor(p.age)], ['Height / Weight', `${fmtHt(p.ht)}${p.wt ? `, ${p.wt} lb` : ''}`], ['Experience', p.exp ? `${p.exp} season${p.exp === 1 ? '' : 's'}` : 'Rookie'],
              ['Status', STATUS_LABEL[p.status] ?? p.status], ['Morale', own ? MORALE_LABEL(p.morale) : '-'], ['Current contract', p.team && p.contract ? contractLine(s, p) : 'None'],
              ['Free agent class', (() => { const f = playerFreeAgentType(s, pid); return f === 'UFA' ? 'Unrestricted' : f === 'RFA' ? 'Restricted' : 'Exclusive rights'; })()],
            ]} />
          </Panel>
          <Panel title="Team Financial Info">
            <KV rows={[
              [`Cap space ${cy}`, <Money v={caps.now.space} d={2} sign />],
              [`Cap space ${cy + 1}`, <Money v={caps.next.space} d={2} sign />],
              [`In pending offers ${cy}`, <Money v={heldAll(cy)} d={2} />],
              [`In pending offers ${cy + 1}`, <Money v={heldAll(cy + 1)} d={2} />],
              ['Cash budget (owner)', <Money v={fin.cashBudget} />],
              [`Cash committed ${cy}`, <Money v={caps.now.cash} />],
              [`This offer: cap hit ${startYear}`, <Money v={hit} d={2} />],
              [`This offer: cash ${startYear}`, <Money v={cashPaid(contract, startYear)} d={2} />],
              [`Space left in ${startYear} if he signs`, <b><Money v={roomAfter} d={2} sign /></b>],
            ]} />
            {caps.now.top51 && startYear === cy && <div class="small dim" style={{ marginTop: '4px' }}>Offseason: only the 51 largest cap charges count, so a new deal pushes out the smallest one.</div>}
          </Panel>
        </div>
        <div class="stack">
          <div class="grid cols-3">
            <div class="col-span-2">
              <Panel title="His Agent Says">
                <div class="speech">{closed ? (last?.text ?? `${p.name} has signed.`) : refuses ? refuses : lastAgent?.text ?? 'We are listening.'}</div>
                {!closed && <div class="small muted" style={{ marginTop: '6px' }}>
                  His current demand: <b>{dem.years} year{dem.years > 1 ? 's' : ''}, {fmtMoney(dem.total)}</b> — {fmtMoney(dem.apy, 2)} a year, {fmtMoney(dem.guaranteed)} guaranteed{neg.demand.signingBonus > 0 ? `, ${fmtMoney(neg.demand.signingBonus)} signing bonus` : ''}{neg.demand.ntc ? ', no-trade clause' : ''}.
                </div>}
                {myOffer && !closed && <div class="team-warn" style={{ margin: '8px 0 0' }} role="status">
                  <div class="row"><span>Your offer of {(() => { const x = offerSummary(myOffer.terms); return `${x.years} year${x.years > 1 ? 's' : ''}, ${fmtMoney(x.total)}`; })()} is on the table. {neg.decisionDate ? <b>He will answer by {fmtDate(neg.decisionDate)}.</b> : 'He has not set a decision date.'} Answers arrive over the following days while other clubs bid.</span>
                    <button id="of-withdraw" class="btn sm" onClick={withdraw}>Withdraw offer</button></div>
                </div>}
              </Panel>
            </div>
            <Panel title="Mood and Market">
              <div class="team-face"><Face mood={neg.mood} /><div><b>{MOOD(neg.mood)}</b><div class="small dim">Mood {Math.round(neg.mood)} of 100</div></div></div>
              <div style={{ margin: '6px 0' }}><Bar v={neg.mood} max={100} color={neg.mood >= 62 ? 'var(--good)' : neg.mood >= 45 ? 'var(--warn)' : 'var(--bad)'} /></div>
              <div class="small muted" style={{ marginBottom: '3px' }}>Rival interest</div>
              {neg.interest.length ? neg.interest.slice().sort((a, b) => b.level - a.level).slice(0, 8).map(x => (
                <div class="row tight" style={{ flexWrap: 'nowrap' }}><span style={{ width: '40px' }}><TeamLink id={x.team} /></span><span class="grow"><Bar v={x.level} max={100} color="var(--info)" /></span><span class="small dim" style={{ width: '62px' }}>{x.level >= 70 ? 'Strong' : x.level >= 45 ? 'Moderate' : 'Mild'}</span>{rivals.some(o => o.team === x.team) && <Pill kind="warn">Offer in</Pill>}</div>
              )) : <div class="dim small">{context === 'extension' ? 'Nobody else can talk to him while he is under contract.' : 'No other club has shown interest.'}</div>}
              {rivals.filter(o => !neg.interest.some(i => i.team === o.team)).map(o => <div class="small"><TeamLink id={o.team} /> <Pill kind="warn">Offer in</Pill></div>)}
            </Panel>
          </div>
          <Tabs id="ct-tab" value={tab} onChange={setTab} tabs={[{ id: 'offer', label: 'Contract Offer' }, { id: 'report', label: 'Scouting Report' }, { id: 'history', label: `Offer History (${neg.history.length})` }]} />
          {tab === 'offer' && (closed ? (
            <Panel title="Talks Are Over"><div class="row"><span>{p.name} has agreed to terms with {s.teams[closed]?.name ?? closed}.</span><button id="of-player" class="btn" onClick={() => go('player', { id: pid })}>Open his player page</button></div></Panel>
          ) : (
            <Panel title="Contract Offer" right={<span class="row tight">
              <button id="of-reset" class="btn sm" onClick={() => setTerms(clone(neg.demand))}>Reset to his demand</button>
            </span>}>
              {refuses && <div class="team-warn" role="alert"><b class="warn">{holdout ? 'He will not negotiate.' : 'He will not talk right now.'}</b> {refuses}{holdout ? ' Only "Meet demand" will work.' : ''}</div>}
              <div class="team-filters" style={{ marginBottom: '8px' }}>
                <span><label for="of-years">Length</label><select id="of-years" value={String(terms.years)} onChange={e => setYears(Number((e.target as HTMLSelectElement).value))}>{[1, 2, 3, 4, 5, 6].map(n => <option value={String(n)}>{n} year{n > 1 ? 's' : ''}</option>)}</select></span>
                <span><label for="of-gtd">Fully guaranteed years</label><select id="of-gtd" value={String(terms.gtdYears)} onChange={e => set({ gtdYears: Number((e.target as HTMLSelectElement).value) })}>{Array.from({ length: terms.years + 1 }, (_, n) => <option value={String(n)}>{n === 0 ? 'None' : `First ${n}`}</option>)}</select></span>
                <span><label for="of-void">Void years</label><select id="of-void" value={String(terms.voidYears)} title="Extra years that only exist to spread the signing bonus" onChange={e => set({ voidYears: Number((e.target as HTMLSelectElement).value) })}>{[0, 1, 2].map(n => <option value={String(n)}>{n}</option>)}</select></span>
                <span class="row tight"><input id="of-ntc" type="checkbox" checked={terms.ntc} onChange={e => set({ ntc: (e.target as HTMLInputElement).checked })} /><label for="of-ntc">No-trade clause</label></span>
              </div>
              <div class="row" style={{ marginBottom: '8px' }}><label for="of-bonus" class="muted" style={{ minWidth: '130px' }}>Signing bonus</label><Stepper id="of-bonus" value={terms.signingBonus} onChange={x => set({ signingBonus: x })} steps={[5, 1, 0.1]} /><span class="small dim">Paid now, spread over up to five years on the cap</span></div>
              <div class="row" style={{ marginBottom: '8px' }}><label for="of-inc" class="muted" style={{ minWidth: '130px' }}>Incentives per year</label><Stepper id="of-inc" value={terms.incentives} onChange={x => set({ incentives: x })} /><span class="small dim">Only paid if earned; no cap charge up front</span></div>
              <div class="scroll-x"><table class="t plain">
                <thead><tr><th>Season</th><th>Base Salary</th><th>Roster Bonus</th><th class="c">Guaranteed</th><th class="r">Minimum</th><th class="r">Cap Hit</th><th class="r">Cash</th></tr></thead>
                <tbody>
                  {contract.years.map((y, i) => (
                    <tr>
                      <td>{y.y}{y.void ? <span class="dim"> (void)</span> : ''}</td>
                      <td>{y.void ? '' : <Stepper id={`of-sal-${i}`} value={terms.salaries[i] ?? 0} onChange={x => setAt('salaries', i, x)} />}</td>
                      <td>{y.void ? '' : <Stepper id={`of-rb-${i}`} value={terms.rosterBonus[i] ?? 0} onChange={x => setAt('rosterBonus', i, x)} steps={[0.5]} />}</td>
                      <td class="c">{y.void ? '' : i < terms.gtdYears ? <span class="good">Yes</span> : <span class="dim">No</span>}</td>
                      <td class="r dim">{y.void ? '' : fmtMoney(minimumSalary(exp + i, startYear + i), 3)}</td>
                      <td class="r"><Money v={capHit(contract, y.y, { scheduled: true })} d={2} /></td>
                      <td class="r"><Money v={cashPaid(contract, y.y)} d={2} /></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <div class="row" style={{ margin: '8px 0' }}>
                <button id="of-copy" class="btn sm" onClick={() => setTerms(t => ({ ...t!, salaries: t!.salaries.map(() => t!.salaries[0]) }))}>Copy year 1 salary to all years</button>
                <button id="of-raise" class="btn sm" onClick={() => setTerms(t => ({ ...t!, salaries: t!.salaries.map((_, i) => r3(t!.salaries[0] * 1.05 ** i)) }))}>Raise 5% a year from year 1</button>
              </div>
              <div class="grid cols-2">
                <KV rows={[
                  ['Your offer', <b>{sum.years} year{sum.years > 1 ? 's' : ''}, <Money v={sum.total} d={2} /></b>], ['Average per year', <Money v={sum.apy} d={2} />], ['Guaranteed', <Money v={sum.guaranteed} d={2} />], [`First-year cap hit (${startYear})`, <Money v={hit} d={2} />],
                ]} />
                <KV rows={[
                  ['His demand', <b>{dem.years} year{dem.years > 1 ? 's' : ''}, <Money v={dem.total} d={2} /></b>], ['Average per year', <span><Money v={dem.apy} d={2} /> <Diff a={sum.apy} b={dem.apy} /></span>], ['Guaranteed', <span><Money v={dem.guaranteed} d={2} /> <Diff a={sum.guaranteed} b={dem.guaranteed} /></span>], [`Space left in ${startYear}`, <Money v={roomAfter} d={2} sign />],
                ]} />
              </div>
              {invalid && <div class="bad" style={{ marginTop: '8px' }} role="alert">{invalid} Change the terms before you submit.</div>}
              {!invalid && roomAfter < 0 && <div class="bad" style={{ marginTop: '8px' }} role="alert">This offer needs {fmtMoney(-roomAfter, 2)} more cap room in {startYear}. Lower the first-year cap hit, or clear space first.</div>}
              <div class="row" style={{ marginTop: '10px' }}>
                <button id="of-submit" class="btn primary" disabled={!!invalid || (!!refuses)} onClick={submit}>Submit offer</button>
                <button id="of-meet" class="btn light" disabled={!!refuses && !holdout} title="Offer exactly what he is asking for" onClick={meet}>Meet demand</button>
                <button id="of-reset2" class="btn" onClick={() => setTerms(clone(neg.demand))}>Reset to his demand</button>
                {neg.decisionDate && myOffer && <span class="muted">He will answer by <b>{fmtDate(neg.decisionDate)}</b>.</span>}
              </div>
            </Panel>
          ))}
          {tab === 'report' && <div class="grid cols-2"><div class="stack"><ReportPanel x={p} /><PersonalityPanel x={p} /></div><RatingsPanel x={p} idp="ct" /></div>}
          {tab === 'history' && <Panel title="Offer History" flush><Table rows={neg.history.slice().reverse()} cols={histCols} empty="Nothing has been said yet." /></Panel>}
        </div>
      </div>
    </div>
  );
}

function Tags({ p }: { p: Player }) {
  const s = useGame(); const cy = capYear(s); const year = cy + 1; const t = s.teams[s.userTeam];
  const fa = playerFreeAgentType(s, p.id);
  if (p.extension) return <Panel title="Tags and Tenders"><div class="good">{p.extension.tag ? `He carries the ${p.extension.tag === 'rfa' ? `restricted tender (${p.extension.tender})` : p.extension.tag === 'erfa' ? 'exclusive-rights tender' : p.extension.tag + ' tag'} for ${p.extension.years[0]?.y}: ` : 'He already has a contract for next year: '}<Money v={p.extension.years[0]?.base ?? 0} d={2} />.</div></Panel>;
  const windowOpen = s.phase === 'TAGS'; const tenderOpen = s.phase === 'TAGS' || s.phase === 'POSTSEASON';
  const used = t.tagsUsed?.[year]; const usedBy = used && used !== p.id ? s.players[used]?.name ?? 'another player' : null;
  const tag = (kind: TagKind, label: string) => {
    const r = act(st => { const res = applyTag(st, p.id, kind); if (res.ok) tx(st, p.team, kind === 'franchise' || kind === 'transition' ? 'tag' : 'tender', `${st.teams[p.team!].nick} place the ${label} on ${p.pos} ${p.name} (${fmtMoney(res.value, 2)})`, [p.id]); return res; });
    report(r, `${label} applied: ${fmtMoney(r.value, 2)} for ${r.year}.`);
  };
  const rfa = rfaTenderValues(s, year, p.id);
  const line = (id: string, kind: TagKind, label: string, value: number, open: boolean, note: string) => (
    <div class="row" style={{ justifyContent: 'space-between', marginBottom: '4px' }}>
      <span><b>{label}</b> <Money v={value} d={2} /><div class="small dim">{note}</div></span>
      <button id={id} class="btn sm" disabled={!open} onClick={() => tag(kind, label)}>Apply {label.toLowerCase()}</button>
    </div>
  );
  return (
    <Panel title={`Tags and Tenders for ${year}`}>
      {fa !== 'ERFA' && <>
        {line('tag-franchise', 'franchise', 'Franchise tag', franchiseTagValue(s, p.pos, year, p.id), windowOpen && !usedBy, 'One year, fully guaranteed. Other clubs must give up two first-round picks.')}
        {line('tag-transition', 'transition', 'Transition tag', transitionTagValue(s, p.pos, year, p.id), windowOpen && !usedBy, 'One year, fully guaranteed. You may match any offer.')}
      </>}
      {fa === 'RFA' && <>
        {line('tag-rfa-first', 'rfa-first', 'First-round tender', rfa.first, tenderOpen, 'Restricted free agent: a first-round pick if you do not match.')}
        {line('tag-rfa-second', 'rfa-second', 'Second-round tender', rfa.second, tenderOpen, 'A second-round pick if you do not match.')}
        {line('tag-rfa-original', 'rfa-original', 'Original-round tender', rfa.original, tenderOpen, 'A pick in the round he was drafted in.')}
        {line('tag-rfa-rofr', 'rfa-rofr', 'Right-of-first-refusal tender', rfa.rofr, tenderOpen, 'You may match; no pick if you do not.')}
      </>}
      {fa === 'ERFA' && line('tag-erfa', 'erfa', 'Exclusive-rights tender', erfaTenderValue(s, p.id, year), tenderOpen, 'Fewer than three seasons: he can only sign with you.')}
      {usedBy && <div class="warn small">The club's {year} tag is already on {usedBy}.</div>}
      {!windowOpen && fa !== 'ERFA' && <div class="small dim">The franchise and transition tags can be applied during the tag window (it opens in mid-February and closes when the league year starts in March).{fa === 'RFA' ? ' Tenders can be made any time after the season.' : ''}</div>}
      {!tenderOpen && fa === 'ERFA' && <div class="small dim">Tenders can be made after the season, before the league year starts in March.</div>}
    </Panel>
  );
}
