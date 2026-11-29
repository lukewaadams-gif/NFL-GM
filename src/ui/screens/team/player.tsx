import { useMemo, useState } from 'preact/hooks';
import type { GameState, Player, Contract } from '../../../engine/types';
import { act, go, store, toast, useGame } from '../../store';
import { Panel, Rt, Bar, Money, Pill, KV, TeamLink, Table, Spark, view, ATTR_LABEL, type Col } from '../../kit';
import { fmtDate, fmtHt, fmtMoney } from '../../../engine/util';
import { capYear, capHitBreakdown, cashPaid, releaseImpact, restructureOptions, applyRestructure, fifthYearOptionValue, exerciseFifthYearOption, declineFifthYearOption, playerFreeAgentType, lastContractYear } from '../../../engine/cap';
import { MORALE_LABEL } from '../../../engine/morale';
import { suggestedFocus } from '../../../engine/development';
import { ACC_LABEL } from '../../../engine/scouting';
import { tx } from '../../../engine/inbox';
import { Big, InjTag, ReleaseModal, StatTable, SIM_COLS, REAL_COLS, STATUS_LABEL, Tabs, contractLine, injuryText, report } from './common';
import { RatingsPanel, PersonalityPanel, ReportPanel } from './ratings';
import { txCols } from './misc';

const ROLE_LABEL: Record<string, string> = { star: 'Expects to be a star', starter: 'Expects to start', rotation: 'Expects a rotation role', backup: 'Accepts a backup role' };
const TAG_LABEL: Record<string, string> = { franchise: 'Franchise tag', transition: 'Transition tag', rfa: 'Restricted free agent tender', erfa: 'Exclusive-rights tender' };
type TabId = 'summary' | 'contract' | 'stats' | 'scouting' | 'history';

function draftLine(p: Player) {
  const d = p.draft; if (!d) return 'Unknown';
  if (!d.round) return `Undrafted, ${d.year}`;
  return `${d.year}, round ${d.round}${d.pick ? `, pick ${d.pick}` : ''}${d.team ? ` (${d.team})` : ''}`;
}

export function PlayerPage({ id }: { id: string }) {
  const s = useGame(); const p = s.players[String(id)];
  const [tab, setTab] = useState<TabId>('summary'); const [release, setRelease] = useState(false);
  if (!p) return <Panel><div>No player was found with this id. He may have left the league.</div></Panel>;
  const v = view(p); const own = p.team === s.userTeam; const fa = p.status === 'FA'; const waived = s.waivers.some(w => w.pid === p.id);
  return (
    <div>
      <div class="team-head">
        <div>
          <h2>{p.name}</h2>
          <div class="muted">{p.pos}{p.jersey != null ? ` · #${p.jersey}` : ''} · {p.status === 'RET' ? 'Retired' : fa ? (waived ? 'On waivers' : 'Free agent') : <><TeamLink id={p.team} full /> · {STATUS_LABEL[p.status]}</>} · Age {Math.floor(p.age)} {p.inj && <InjTag p={p} long />} {p.holdout && <Pill kind="bad">Holding out</Pill>} {p.tradeRequest && <Pill kind="warn">Wants a trade</Pill>} {p.onBlock && <Pill kind="info">On the trade block</Pill>}</div>
        </div>
        <div class="row">
          {own && <button id="pl-talk" class="btn primary" onClick={() => go('contract', { id: p.id })}>Open contract talks</button>}
          {own && <button id="pl-trade" class="btn" onClick={() => go('trade', { pid: p.id })}>Trade</button>}
          {own && <button id="pl-shop" class="btn" onClick={() => go('shop', { pid: p.id })}>Shop</button>}
          {own && <button id="pl-release" class="btn danger" onClick={() => setRelease(true)}>Release</button>}
          {!own && !fa && p.team && <button id="pl-propose" class="btn primary" onClick={() => go('trade', { pid: p.id })}>Propose trade</button>}
          {fa && !waived && p.status !== 'RET' && <button id="pl-talk" class="btn primary" onClick={() => go('contract', { id: p.id })}>Open contract talks</button>}
          {waived && <button id="pl-waivers" class="btn" onClick={() => go('waivers')}>Go to the waiver wire</button>}
        </div>
        <div class="team-big">
          <Big label="Overall"><Rt v={v.ovr} /></Big><Big label="Scheme"><Rt v={v.schemeOvr} /></Big><Big label="Potential"><Rt v={v.pot} /></Big>
        </div>
      </div>
      <Tabs id="pl-tab" value={tab} onChange={setTab} tabs={[{ id: 'summary', label: 'Summary' }, { id: 'contract', label: 'Contract' }, { id: 'stats', label: 'Stats' }, { id: 'scouting', label: 'Scouting' }, { id: 'history', label: 'History' }]} />
      {tab === 'summary' && <Summary p={p} />}
      {tab === 'contract' && <ContractTab p={p} onRelease={() => setRelease(true)} />}
      {tab === 'stats' && <StatsTab p={p} />}
      {tab === 'scouting' && <ScoutingTab p={p} />}
      {tab === 'history' && <HistoryTab p={p} />}
      {release && <ReleaseModal pid={p.id} onClose={() => setRelease(false)} />}
    </div>
  );
}

function Summary({ p }: { p: Player }) {
  const s = useGame(); const own = p.team === s.userTeam;
  const log = (p.gameLog ?? []).slice(-10).reverse();
  return (
    <div class="grid cols-3">
      <div class="stack">
        <Panel title="Personal Details">
          <KV rows={[
            ['Age', `${Math.floor(p.age)}${p.bd ? ` (born ${fmtDate(p.bd, false)})` : ''}`],
            ['Height / Weight', `${fmtHt(p.ht)}${p.wt ? `, ${p.wt} lb` : ''}`],
            ['College', p.college ?? '-'],
            ['Experience', p.exp ? `${p.exp} season${p.exp === 1 ? '' : 's'}` : 'Rookie'],
            ['Drafted', draftLine(p)],
            ['Team', <TeamLink id={p.team} full />],
            ['Acquired', p.team ? `${p.acquired ? fmtDate(p.acquired, false) : 'Before this career'}${p.yearsWithTeam ? ` · ${p.yearsWithTeam} season${p.yearsWithTeam === 1 ? '' : 's'} with the club` : ''}` : '-'],
            ['Contract', p.team && p.contract ? <a class="link" onClick={() => go('contract', { id: p.id })}>{contractLine(s, p)}</a> : 'None'],
            ['Role expectation', ROLE_LABEL[p.role ?? ''] ?? '-'],
          ]} />
        </Panel>
        <Panel title="Status and Health">
          <KV rows={[
            ['Roster status', STATUS_LABEL[p.status] ?? p.status],
            ['Health', p.inj ? <span class="bad">{injuryText(p)}</span> : <span class="good">Healthy</span>],
            ...(p.inj ? [['Can return this season', p.inj.seasonEnding || p.inj.canReturn === false ? 'No' : 'Yes'] as [string, string]] : []),
            ['Morale', <span class={p.morale < 35 ? 'bad' : p.morale < 50 ? 'warn' : p.morale >= 70 ? 'good' : ''}>{MORALE_LABEL(p.morale)} ({Math.round(p.morale)})</span>],
            ['Training focus', p.trainingFocus ? ATTR_LABEL[p.trainingFocus] ?? p.trainingFocus : own ? `Staff decides (${ATTR_LABEL[suggestedFocus(s, p)] ?? '-'})` : 'Unknown'],
          ]} />
          <div style={{ marginTop: '6px' }}><Bar v={p.morale} max={100} color={p.morale < 35 ? 'var(--bad)' : p.morale < 50 ? 'var(--warn)' : 'var(--good)'} /></div>
          {(p.moraleNotes ?? []).length > 0 && <ul class="small muted" style={{ margin: '6px 0 0', paddingLeft: '18px' }}>{p.moraleNotes!.slice(-5).map(x => <li>{x}</li>)}</ul>}
        </Panel>
      </div>
      <div class="stack">
        <RatingsPanel x={p} idp="pl" />
        <PersonalityPanel x={p} />
      </div>
      <div class="stack">
        <ReportPanel x={p} />
        <Panel title="Recent Games" flush>
          <StatTable first="Game" cols={SIM_COLS.filter(c => c[0] !== 'g')} empty="No games on record yet. Game logs are kept for your own players and for playoff games."
            rows={log.map(g => ({ label: <a class="link">Week {g.week} {g.opp.startsWith('@') ? 'at ' + g.opp.slice(1) : 'vs ' + g.opp}</a>, line: g.line, onClick: () => go('game', { id: g.gid }) }))} />
        </Panel>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ contract tab
function YearTable({ c, title, s, pid, own }: { c: Contract; title: string; s: GameState; pid: string; own: boolean }) {
  const cy = capYear(s); const imp = own ? releaseImpact(s, pid) : null;
  const tot = { base: 0, pro: 0, roster: 0, workout: 0, option: 0, hit: 0, gtd: 0, cash: 0 };
  const rows = c.years.map(y => {
    const b = capHitBreakdown(c, y.y); const cash = cashPaid(c, y.y);
    tot.base += y.base; tot.pro += y.pro; tot.roster += y.roster; tot.workout += y.workout; tot.option += y.option; tot.hit += b.total; tot.gtd += y.gtd; tot.cash += cash;
    return { y, b, cash };
  });
  return (
    <Panel title={title} flush>
      <div class="scroll-x"><table class="t">
        <thead><tr><th>Year</th><th class="r">Base Salary</th><th class="r" title="Signing bonus proration">Proration</th><th class="r">Roster Bonus</th><th class="r">Workout Bonus</th><th class="r">Option Bonus</th><th class="r">Cap Hit</th><th class="r">Guaranteed</th><th class="r">Cash Paid</th><th class="r" title="Dead money this year if he were released today">Dead Money if Released</th></tr></thead>
        <tbody>
          {rows.map(({ y, b, cash }) => (
            <tr class={y.y === cy ? 'sel' : ''}>
              <td>{y.y}{y.void ? <span class="dim"> (void)</span> : ''}{y.y < cy ? <span class="dim"> (past)</span> : ''}</td>
              <td class="r"><Money v={y.base} d={2} /></td><td class="r"><Money v={y.pro} d={2} /></td><td class="r"><Money v={y.roster} d={2} /></td><td class="r"><Money v={y.workout} d={2} /></td><td class="r"><Money v={y.option} d={2} /></td>
              <td class="r bold"><Money v={b.total} d={2} />{b.vsbCredit > 0 ? <span class="dim" title="Veteran salary benefit"> *</span> : ''}</td>
              <td class="r"><Money v={y.gtd} d={2} /></td><td class="r"><Money v={cash} d={2} /></td>
              <td class="r">{y.y === cy && imp?.ok ? <span title={`Cap space gained by releasing him: ${fmtMoney(imp.savingsNow, 2)}`}><Money v={imp.deadNow} d={2} /></span> : <span class="dim">-</span>}</td>
            </tr>
          ))}
          <tr class="group"><td>Total</td><td class="r"><Money v={tot.base} d={2} /></td><td class="r"><Money v={tot.pro} d={2} /></td><td class="r"><Money v={tot.roster} d={2} /></td><td class="r"><Money v={tot.workout} d={2} /></td><td class="r"><Money v={tot.option} d={2} /></td><td class="r"><Money v={tot.hit} d={2} /></td><td class="r"><Money v={tot.gtd} d={2} /></td><td class="r"><Money v={tot.cash} d={2} /></td><td /></tr>
        </tbody>
      </table></div>
    </Panel>
  );
}

function Restructure({ p }: { p: Player }) {
  const s = useGame(); const o = restructureOptions(s, p.id);
  const [amt, setAmt] = useState<number | null>(null); const [voids, setVoids] = useState(0);
  if (!o.ok) return <Panel title="Restructure"><div class="muted">{o.reason}</div></Panel>;
  const opt = o.options.find(x => x.voidYears === voids) ?? o.options[0];
  const a = Math.min(amt ?? o.maxConvert, o.maxConvert); const per = a / opt.prorationYears;
  const apply = () => {
    const r = act(st => { const res = applyRestructure(st, p.id, a, opt.voidYears); if (res.ok) tx(st, p.team, 'restructure', `${st.teams[p.team!].nick} restructure the contract of ${p.pos} ${p.name}, converting ${fmtMoney(res.converted, 2)} of salary into bonus`, [p.id]); return res; });
    if (report(r, `Restructured: ${fmtMoney(r.capSavedNow, 2)} of cap space created this year.`)) setAmt(null);
  };
  return (
    <Panel title="Restructure" right={(p.contract?.restructured ?? []).length ? <span class="small dim">Restructured in {p.contract!.restructured!.join(', ')}</span> : undefined}>
      <div class="muted small" style={{ marginBottom: '6px' }}>Turn part of this year's base salary into a signing bonus spread over the coming years. He is paid the same cash, so he does not need to agree. Base salary {fmtMoney(o.base, 2)}; up to {fmtMoney(o.maxConvert, 2)} can be converted.</div>
      <div class="row">
        <label for="rs-amount">Amount to convert</label>
        <input id="rs-amount" type="range" min={0} max={o.maxConvert} step={0.05} value={a} style={{ flex: 1, minWidth: '140px' }} onInput={e => setAmt(Number((e.target as HTMLInputElement).value))} />
        <b class="num"><Money v={a} d={2} /></b>
      </div>
      <div class="row" style={{ marginTop: '6px' }}>
        <label for="rs-void">Void years to add</label>
        <select id="rs-void" value={String(opt.voidYears)} onChange={e => setVoids(Number((e.target as HTMLSelectElement).value))}>
          {o.options.map(x => <option value={String(x.voidYears)}>{x.voidYears === 0 ? 'None' : x.voidYears} — spread over {x.prorationYears} years</option>)}
        </select>
      </div>
      <KV rows={[
        [`Cap saved now (${o.year})`, <Money v={a - per} d={2} sign />],
        ['Added to each later year', <span><Money v={per} d={2} /> <span class="dim">in {Object.keys(opt.addedByYear).join(', ')}</span></span>],
      ]} />
      <div class="row" style={{ marginTop: '8px' }}><button id="rs-apply" class="btn primary" disabled={a < 0.05} onClick={apply}>Restructure contract</button></div>
    </Panel>
  );
}

function FifthYear({ p }: { p: Player }) {
  const s = useGame(); const o = fifthYearOptionValue(s, p.id);
  const TIER: Record<string, string> = { basic: 'Basic', playtime: 'Playing time', probowl1: 'One Pro Bowl', probowl2: 'Two or more Pro Bowls' };
  return (
    <Panel title="Fifth-Year Option">
      <KV rows={[['Option season', o.year], ['Salary (fully guaranteed)', <Money v={o.value} d={2} />], ['Tier', `${TIER[o.tier]} (${o.proBowls} Pro Bowl selection${o.proBowls === 1 ? '' : 's'})`]]} />
      {!o.eligible && <div class="muted small" style={{ marginTop: '6px' }}>{o.reason}</div>}
      <div class="row" style={{ marginTop: '8px' }}>
        <button id="fyo-exercise" class="btn primary" disabled={!o.eligible} onClick={() => { const r = act(st => { const x = exerciseFifthYearOption(st, p.id); if (st.players[p.id].contract?.fifthYearOption === 'exercised') tx(st, p.team, 'option', `${st.teams[p.team!].nick} exercise the fifth-year option on ${p.pos} ${p.name} (${fmtMoney(x.value, 2)})`, [p.id]); return x; }); toast(s.players[p.id].contract?.fifthYearOption === 'exercised' ? `Option exercised: ${fmtMoney(r.value, 2)} for ${r.year}.` : r.reason ?? 'The option could not be exercised.'); }}>Exercise fifth-year option</button>
        <button id="fyo-decline" class="btn" disabled={!o.eligible} onClick={() => { act(st => declineFifthYearOption(st, p.id)); toast('Fifth-year option declined.'); }}>Decline option</button>
      </div>
    </Panel>
  );
}

function ContractTab({ p, onRelease }: { p: Player; onRelease: () => void }) {
  const s = useGame(); const own = p.team === s.userTeam; const c = p.team ? p.contract : undefined; const cy = capYear(s);
  if (!c) return (
    <Panel title="Contract">
      <div class="row"><span>{p.name} is not under contract.</span>{p.status === 'FA' && <button id="ct-talk" class="btn primary" onClick={() => go('contract', { id: p.id })}>Open contract talks</button>}</div>
    </Panel>
  );
  const faType = playerFreeAgentType(s, p.id);
  return (
    <div class="stack">
      <div class="grid cols-3">
        <Panel title="Summary">
          <KV rows={[
            ['Signed', c.signed], ['Runs through', lastContractYear(c)], ['Total value', <Money v={c.total} d={2} />], ['Average per year', <Money v={c.apy} d={2} />], ['Guaranteed at signing', <Money v={c.gtdTotal} d={2} />],
            ['Free agent class at expiry', faType === 'UFA' ? 'Unrestricted' : faType === 'RFA' ? 'Restricted' : 'Exclusive rights'],
          ]} />
        </Panel>
        <Panel title="Tags, Clauses and Options">
          <div class="row">
            {c.rookie && <Pill>Rookie contract</Pill>}{c.ntc && <Pill kind="warn">No-trade clause</Pill>}{c.tag && <Pill kind="info">{TAG_LABEL[c.tag]}{c.tender ? ` (${c.tender})` : ''}</Pill>}
            {c.fifthYearOption && <Pill kind={c.fifthYearOption === 'exercised' ? 'good' : undefined}>Fifth-year option {c.fifthYearOption}</Pill>}{c.vsb && <Pill>Veteran salary benefit</Pill>}
            {c.years.some(y => y.void) && <Pill>{c.years.filter(y => y.void).length} void year(s)</Pill>}{(c.restructured ?? []).length > 0 && <Pill>Restructured {c.restructured!.join(', ')}</Pill>}
            {p.extension && <Pill kind="good">{p.extension.tag ? TAG_LABEL[p.extension.tag] : 'Extension'} agreed from {p.extension.years[0]?.y}</Pill>}
            {!c.rookie && !c.ntc && !c.tag && !c.fifthYearOption && !c.vsb && !p.extension && !c.years.some(y => y.void) && !(c.restructured ?? []).length && <span class="dim">Nothing special in this deal.</span>}
          </div>
          {c.nltbe ? <div class="small muted" style={{ marginTop: '6px' }}>Incentives of up to {fmtMoney(c.nltbe, 2)} a year, not counted on the cap unless earned.</div> : null}
        </Panel>
        <Panel title="Actions">
          {own ? (
            <div class="row">
              <button id="ct-talk" class="btn primary" onClick={() => go('contract', { id: p.id })}>Open contract talks</button>
              <button id="ct-trade" class="btn" onClick={() => go('trade', { pid: p.id })}>Trade</button>
              <button id="ct-shop" class="btn" onClick={() => go('shop', { pid: p.id })}>Shop</button>
              <button id="ct-release" class="btn danger" onClick={onRelease}>Release</button>
            </div>
          ) : <div class="row"><span class="muted">He is under contract with <TeamLink id={p.team} full />.</span><button id="ct-propose" class="btn primary" onClick={() => go('trade', { pid: p.id })}>Propose trade</button></div>}
        </Panel>
      </div>
      <YearTable c={c} title={`Current Contract, Year by Year (${cy} highlighted)`} s={s} pid={p.id} own={own} />
      {p.extension && <YearTable c={p.extension} title={p.extension.tag ? `${TAG_LABEL[p.extension.tag]} for ${p.extension.years[0]?.y}` : 'Agreed Extension'} s={s} pid={p.id} own={false} />}
      {own && <div class="grid cols-2">
        <Restructure p={p} />
        {c.fifthYearOption === 'available' && <FifthYear p={p} />}
      </div>}
    </div>
  );
}

// ------------------------------------------------------------------ stats tab
function StatsTab({ p }: { p: Player }) {
  const s = useGame();
  const keys = Object.keys(p.stats).sort();
  const real = s.realStats[p.id] ?? {};
  return (
    <div class="stack">
      <Panel title="Simulated Statistics" flush>
        <StatTable first="Season" cols={SIM_COLS} empty="He has not played in a simulated game yet." rows={keys.map(k => ({ label: k.endsWith('P') ? `${k.slice(0, -1)} playoffs` : k, line: p.stats[k] }))} />
      </Panel>
      <Panel title="Real-Life Statistics" right={<span class="small dim">Actual NFL seasons from the record books</span>} flush>
        <StatTable first="Season" cols={REAL_COLS} empty="No real-life statistics on file for him." rows={Object.keys(real).sort().map(k => ({ label: k, line: real[k] }))} />
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ scouting tab
type Metric = [label: string, f: (st: Record<string, number>) => number | null, lowerBetter?: boolean, digits?: number];
const d = (a: number | undefined, b: number | undefined) => (b ? (a ?? 0) / b : null);
const METRICS: Record<string, Metric[]> = {
  QB: [['Passing yards per game', t => d(t.pyd, t.g)], ['Yards per attempt', t => d(t.pyd, t.att), false, 2], ['Completion percentage', t => { const x = d(t.cmp, t.att); return x == null ? null : x * 100; }], ['Touchdowns per 100 attempts', t => { const x = d(t.ptd, t.att); return x == null ? null : x * 100; }, false, 2], ['Interceptions per 100 attempts', t => { const x = d(t.int, t.att); return x == null ? null : x * 100; }, true, 2]],
  RB: [['Rushing yards per game', t => d(t.ryd, t.g)], ['Yards per carry', t => d(t.ryd, t.car), false, 2], ['Rushing touchdowns per game', t => d(t.rtd, t.g), false, 2], ['Receiving yards per game', t => d(t.recyd, t.g)]],
  WR: [['Receiving yards per game', t => d(t.recyd, t.g)], ['Catch rate', t => { const x = d(t.rec, t.tgt); return x == null ? null : x * 100; }], ['Yards per reception', t => d(t.recyd, t.rec)], ['Receiving touchdowns per game', t => d(t.rectd, t.g), false, 2]],
  OL: [['Pressures allowed per 100 snaps', t => { const x = d(t.pressuresAllowed, t.snaps); return x == null ? null : x * 100; }, true, 2], ['Sacks allowed per 100 snaps', t => { const x = d(t.sacksAllowed, t.snaps); return x == null ? null : x * 100; }, true, 2], ['Snaps per game', t => d(t.snaps, t.g)]],
  FRONT: [['Tackles per game', t => d(t.tkl, t.g), false, 2], ['Sacks per game', t => d(t.sacks, t.g), false, 2], ['Tackles for loss per game', t => d(t.tfl, t.g), false, 2], ['Quarterback hits per game', t => d(t.qbh, t.g), false, 2]],
  DB: [['Tackles per game', t => d(t.tkl, t.g), false, 2], ['Interceptions per game', t => d(t.ints, t.g), false, 2], ['Passes defended per game', t => d(t.pd, t.g), false, 2]],
  K: [['Field goal percentage', t => { const x = d(t.fgm, t.fga); return x == null ? null : x * 100; }], ['Extra point percentage', t => { const x = d(t.xpm, t.xpa); return x == null ? null : x * 100; }], ['Field goals made per game', t => d(t.fgm, t.g), false, 2]],
  P: [['Yards per punt', t => d(t.puntyd, t.punts)], ['Punts per game', t => d(t.punts, t.g)]],
};
const metricsFor = (pos: string): Metric[] => METRICS[pos === 'FB' ? 'RB' : pos === 'TE' ? 'WR' : ['OT', 'OG', 'C'].includes(pos) ? 'OL' : ['EDGE', 'DT', 'LB'].includes(pos) ? 'FRONT' : ['CB', 'S'].includes(pos) ? 'DB' : pos] ?? [];

function ScoutingTab({ p }: { p: Player }) {
  const s = useGame(); const ver = store.version; const key = String(s.season); const v = view(p);
  const sv = s.scouting.views[p.id]; const hist = sv?.history ?? []; const rh = p.ratingHistory ?? [];
  const pct = useMemo(() => {
    const ms = metricsFor(p.pos); const mine = p.stats[key]; if (!mine?.g) return null;
    const group = Object.values(s.players).filter(x => x.pos === p.pos && (x.stats[key]?.g ?? 0) > 0 && (x.stats[key]?.snaps ?? 0) >= (mine.g >= 4 ? 100 : 1)).map(x => x.stats[key]);
    return { n: group.length, rows: ms.map(([label, f, low, dg]) => {
      const mv = f(mine); const vals = group.map(f).filter((x): x is number => x != null);
      if (mv == null || vals.length < 3) return { label, value: null as number | null, pct: null as number | null, dg: dg ?? 1 };
      const worse = vals.filter(x => (low ? x > mv : x < mv)).length; const same = vals.filter(x => x === mv).length;
      return { label, value: mv, pct: Math.round(((worse + same * 0.5) / vals.length) * 100), dg: dg ?? 1 };
    }) };
  }, [ver, p.id]);
  const notes: string[] = [];
  const gap = v.pot - v.ovr;
  notes.push(gap >= 8 ? `Our staff sees a lot of growth left: about ${gap} points between what he is and what he could become.` : gap >= 3 ? `There is some room to grow (about ${gap} points).` : 'He is at or very close to his ceiling.');
  if (p.age >= 30) notes.push(`At ${Math.floor(p.age)} physical decline is a risk at ${p.pos}; expect speed, agility and strength to go first.`); else if (p.age <= 24) notes.push(`At ${Math.floor(p.age)} he is still developing; playing time and good coaching speed that up.`);
  if (p.team === s.userTeam) notes.push(p.trainingFocus ? `Training focus set by you: ${ATTR_LABEL[p.trainingFocus] ?? p.trainingFocus}.` : `Training focus chosen by the staff: ${ATTR_LABEL[suggestedFocus(s, p)] ?? 'general work'}.`);
  if (rh.length >= 2) { const dl = rh[rh.length - 1].ovr - rh[0].ovr; if (s.settings.ratingsHidden === false || p.team === s.userTeam) notes.push(dl > 0 ? `Up ${dl} overall since ${fmtDate(rh[0].date, false)}.` : dl < 0 ? `Down ${-dl} overall since ${fmtDate(rh[0].date, false)}.` : `No change in overall rating since ${fmtDate(rh[0].date, false)}.`); }
  const histCols: Col<{ date: string; ovr: number; pot: number; acc: number }>[] = [
    { key: 'date', label: 'Date', sort: h => h.date, render: h => fmtDate(h.date, false) },
    { key: 'ovr', label: 'Overall', align: 'r', render: h => <Rt v={h.ovr} /> }, { key: 'pot', label: 'Potential', align: 'r', render: h => <Rt v={h.pot} /> },
    { key: 'acc', label: 'Accuracy', render: h => ACC_LABEL(h.acc) },
  ];
  return (
    <div class="grid cols-3">
      <div class="stack">
        <ReportPanel x={p} />
        <Panel title="Development Notes"><ul style={{ margin: 0, paddingLeft: '18px' }}>{notes.map(x => <li>{x}</li>)}</ul></Panel>
      </div>
      <div class="stack">
        <Panel title="Scouting History" right={<span class="small dim">Current accuracy: {ACC_LABEL(v.acc)}</span>} flush>
          <Table rows={hist.slice().reverse()} cols={histCols} plain empty="No scouting snapshots yet. Your own players, the watch list and the top of your board are refreshed every month." />
        </Panel>
        <Panel title="Trend">
          <div class="grid cols-2">
            <div><div class="small muted">Scout's overall estimate</div><Spark values={hist.map(h => h.ovr)} /></div>
            <div><div class="small muted">Scout's potential estimate</div><Spark values={hist.map(h => h.pot)} color="var(--good)" /></div>
            {(!s.settings.ratingsHidden) && <div><div class="small muted">True overall by date</div><Spark values={rh.map(h => h.ovr)} color="var(--warn)" /></div>}
            <div><div class="small muted">Scouting accuracy (%)</div><Spark values={hist.map(h => h.acc * 100)} color="var(--fg2)" min={0} max={100} /></div>
          </div>
        </Panel>
      </div>
      <Panel title={`${s.season} Percentile Rank Among ${p.pos}s`} right={pct ? <span class="small dim">{pct.n} players compared</span> : undefined}>
        {!pct ? <div class="dim">He has not played this season, so there is nothing to rank.</div> : (
          <div class="team-pct">
            {pct.rows.map(r => [<span class="muted">{r.label}</span>, <span class="num right">{r.value == null ? '-' : r.value.toFixed(r.dg)}</span>, r.pct == null ? <span class="dim small">Not enough data</span> : <Bar v={r.pct} max={100} color={r.pct >= 75 ? 'var(--good)' : r.pct >= 40 ? 'var(--info)' : 'var(--bad)'} />, <span class="num right">{r.pct == null ? '' : `${r.pct}%`}</span>])}
          </div>
        )}
        <div class="small dim" style={{ marginTop: '8px' }}>100% is the best at the position. From simulated games this season.</div>
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ history tab
function HistoryTab({ p }: { p: Player }) {
  const s = useGame();
  const txs = s.transactions.filter(t => t.pids?.includes(p.id)); const seen = new Set<string>();
  const uniq = txs.filter(t => { const k = t.date + t.text; if (seen.has(k)) return false; seen.add(k); return true; }).reverse();
  const awards = s.awards.filter(a => a.pid === p.id);
  return (
    <div class="grid cols-3">
      <div class="col-span-2"><Panel title="Transactions" flush><Table rows={uniq} cols={txCols(true).filter(c => c.key !== 'pl')} max={60} empty="No transactions involving him since this career began." /></Panel></div>
      <div class="stack">
        <Panel title="Draft"><KV rows={[['Drafted', draftLine(p)], ['College', p.college ?? '-'], ['Seasons in the league', p.exp]]} /></Panel>
        <Panel title="Awards" flush>
          <Table rows={awards.slice().reverse()} plain empty="No awards yet." cols={[{ key: 'season', label: 'Season', render: a => a.season }, { key: 'name', label: 'Award', render: a => a.name }, { key: 'team', label: 'Team', render: a => <TeamLink id={a.team} /> }]} />
        </Panel>
      </div>
    </div>
  );
}
