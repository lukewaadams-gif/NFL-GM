import { useMemo } from 'preact/hooks';
import { useGame, act, go } from '../../store';
import { Panel, KV, Money, Pill, Stepper, Spark, Bar, PlayerLink } from '../../kit';
import { capYear, leagueCap, teamCapSummary, expiringContracts, franchiseTagValue, fifthYearOptionValue } from '../../../engine/cap';
import { pendingOfferCap } from '../../../engine/contracts';
import { fairTicketPrice, financeTotals } from '../../../engine/owner';
import { fmtMoney } from '../../../engine/util';
import { OfficeNav, Note, financeView, isOwnerGm, version, num, type FinLine } from './common';

const interestLabel = (v: number) => (v >= 85 ? 'Feverish' : v >= 70 ? 'High' : v >= 55 ? 'Solid' : v >= 40 ? 'Lukewarm' : 'Low');
const marketLabel = (m: number) => (m >= 4.5 ? 'Huge market' : m >= 3.5 ? 'Large market' : m >= 2.5 ? 'Mid-sized market' : m >= 1.5 ? 'Small market' : 'Very small market');
const loyaltyLabel = (v: number) => (v >= 80 ? 'Die-hard' : v >= 65 ? 'Loyal' : v >= 50 ? 'Steady' : v >= 35 ? 'Fair-weather' : 'Fickle');

function LineTable({ title, lines, tot, last, lastLabel, year }: { title: string; lines: FinLine[]; tot: { ytd: number; proj: number }; last: number | undefined; lastLabel: string; year: number }) {
  return (
    <Panel title={title} flush>
      <div class="scroll-x">
        <table class="t plain">
          <thead><tr><th>Item</th><th class="r">{lastLabel}</th><th class="r">{year} to date</th><th class="r" title="Year to date carried forward to the end of the league year at the pace so far">Projected</th></tr></thead>
          <tbody>
            {lines.map(l => <tr title={l.why}><td>{l.label}</td><td class="r dim">-</td><td class="r"><Money v={l.ytd} /></td><td class="r"><Money v={l.proj} /></td></tr>)}
            <tr class="office-total"><td>Total</td><td class="r"><Money v={last} /></td><td class="r"><Money v={tot.ytd} /></td><td class="r"><Money v={tot.proj} /></td></tr>
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function Finances() {
  const s = useGame(); const t = s.teams[s.userTeam]; const f = t.finance; const cy = capYear(s);
  const owner = isOwnerGm(s);
  const d = useMemo(() => {
    const cs = teamCapSummary(s, t.id); const next = teamCapSummary(s, t.id, cy + 1);
    const fv = financeView(s, t);
    const exp = expiringContracts(s, t.id);
    const best = exp.filter(e => e.faType !== 'ERFA').map(e => s.players[e.pid]).sort((a, b) => b.ovr - a.ovr)[0];
    const options = Object.values(s.players).filter(p => p.team === t.id && p.contract?.fifthYearOption === 'available').map(p => ({ p, o: fifthYearOptionValue(s, p.id) }));
    const home = s.games.filter(g => g.home === t.id && g.attendance != null).sort((a, b) => a.date.localeCompare(b.date));
    const latestSeason = home.length ? home[home.length - 1].season : s.season;
    const att = home.filter(g => g.season === latestSeason).map(g => g.attendance!);
    return { cs, next, fv, exp, best, options, att, latestSeason, pending: pendingOfferCap(s, t.id), pendingNext: pendingOfferCap(s, t.id, cy + 1), tagValue: best ? franchiseTagValue(s, best.pos, cy + 1, best.id) : 0 };
  }, [version()]);
  const { cs, next, fv } = d;
  const tot = financeTotals(f);
  const avgAtt = f.season.homeGames ? f.season.attendance / f.season.homeGames : 0;
  const fair = fairTicketPrice(t);
  const cashLeft = f.cashBudget - cs.cash;
  const setPrice = (v: number) => act(st => { st.teams[st.userTeam].finance.ticketPrice = Math.max(20, Math.min(400, Math.round(v))); });
  const last = fv.last;
  const lastLabel = last ? String(last.year) : 'Last year';
  const opBudget = f.staffBudget + f.scoutingCollege + f.scoutingPro;
  const opSpent = f.season.staffCash + f.season.scouting;

  return (
    <div class="stack">
      <OfficeNav here="finances" />
      <div class="grid cols-3">
        <Panel title="Financial Summary" right={<button id="fin-open-salaries" class="btn sm" onClick={() => go('salaries')}>Explain the cap</button>}>
          <KV rows={[
            ['Player cash budget', <span><Money v={f.cashBudget} /> <span class="dim small">set by {owner ? 'you as owner' : t.owner.name}</span></span>],
            ['Player cash committed', <span><Money v={cs.cash} /> <span class={`small ${cashLeft < 0 ? 'bad' : 'dim'}`}>{cashLeft < 0 ? `${fmtMoney(-cashLeft)} over budget` : `${fmtMoney(cashLeft)} under budget`}</span></span>],
            [`${cy} cap space`, <span><Money v={cs.space} sign /> <span class="dim small">of {fmtMoney(cs.limit)}{cs.top51 ? ', top 51 only' : ''}</span></span>],
            [`${cy + 1} cap space`, <span><Money v={next.space} sign /> <span class="dim small">{next.rosterCount} players signed</span></span>],
            ['Market size', <div class="row tight"><div class="grow"><Bar v={t.market} max={5} color="var(--info)" /></div><span class="small">{marketLabel(t.market)}</span></div>],
            ['Fan loyalty', <div class="row tight"><div class="grow"><Bar v={t.fanLoyalty} max={100} color="var(--good)" /></div><span class="small">{loyaltyLabel(t.fanLoyalty)}</span></div>],
            ['Fan interest', <div class="row tight"><div class="grow"><Bar v={f.fanInterest} max={100} color="var(--warn)" /></div><span class="small">{interestLabel(f.fanInterest)} ({f.fanInterest})</span></div>],
            ['Profit to date', <Money v={tot.profit} sign />],
          ]} />
          <Note>Cash is what you actually pay players this year; the cap charge spreads bonuses over several years. The owner limits cash, the league limits the cap.</Note>
        </Panel>

        <Panel title="Attendance">
          <KV rows={[
            ['Ticket price', owner
              ? <span class="row tight">
                  <button id="fin-ticket-minus5" class="btn sm" onClick={() => setPrice(f.ticketPrice - 5)}>-$5</button>
                  <button id="fin-ticket-minus1" class="btn sm" onClick={() => setPrice(f.ticketPrice - 1)}>-$1</button>
                  <input id="fin-ticket-price" type="number" class="num" style={{ width: '70px', textAlign: 'right' }} value={f.ticketPrice} onChange={e => setPrice(Number((e.target as HTMLInputElement).value) || f.ticketPrice)} />
                  <button id="fin-ticket-plus1" class="btn sm" onClick={() => setPrice(f.ticketPrice + 1)}>+$1</button>
                  <button id="fin-ticket-plus5" class="btn sm" onClick={() => setPrice(f.ticketPrice + 5)}>+$5</button>
                </span>
              : <span><b class="num">${f.ticketPrice}</b> <Pill>Set by the owner</Pill></span>],
            ['Price fans will bear', <span class="num">${fair} <span class={`small ${f.ticketPrice > fair ? 'warn' : 'dim'}`}>{f.ticketPrice > fair ? 'you are above it: expect empty seats' : 'you are at or below it'}</span></span>],
            ['Average attendance', avgAtt ? <span class="num">{num(avgAtt)} <span class="dim small">of {num(t.stadiumCapacity)} ({Math.round(avgAtt / t.stadiumCapacity * 100)}% full)</span></span> : <span class="dim">No home games yet (capacity {num(t.stadiumCapacity)})</span>],
            ['Home games played', <span class="num">{f.season.homeGames} of {fv.homeGamesTotal}</span>],
            ['Revenue per game', f.season.homeGames ? <span><Money v={(f.season.gate + f.season.merch) / f.season.homeGames} d={2} /> <span class="dim small">gate {fmtMoney(f.season.gate / f.season.homeGames, 2)} + merchandise</span></span> : <span class="dim">-</span>],
          ]} />
          <div style={{ marginTop: '8px' }}>
            <div class="small muted">Attendance by home game, {d.latestSeason}</div>
            <Spark values={d.att} w={320} h={60} min={Math.round(Math.min(...d.att, t.stadiumCapacity) * 0.9)} max={t.stadiumCapacity} color="var(--good)" />
          </div>
          {owner && s.settings.auto.ticketPrice === 'staff' && <Note>Ticket pricing is delegated to your staff in the automation settings; a price you set here can be changed by them.</Note>}
        </Panel>

        <Panel title="Budget Information" right={<button id="fin-open-accounting" class="btn sm" onClick={() => go('accounting')}>Open accounting sheet</button>}>
          <div class="scroll-x">
            <table class="t plain">
              <thead><tr><th>Budget</th><th class="r">Budget</th><th class="r">Spent to date</th><th class="r">Remaining</th></tr></thead>
              <tbody>
                <tr><td>Player cash</td><td class="r"><Money v={f.cashBudget} /></td><td class="r"><Money v={f.season.playerCash} /></td><td class="r"><Money v={f.cashBudget - f.season.playerCash} sign /></td></tr>
                <tr><td>Coaches and staff</td><td class="r"><Money v={f.staffBudget} /></td><td class="r"><Money v={f.season.staffCash} /></td><td class="r"><Money v={f.staffBudget - f.season.staffCash} sign /></td></tr>
                <tr><td>Scouting</td><td class="r"><Money v={f.scoutingCollege + f.scoutingPro} /></td><td class="r"><Money v={f.season.scouting} /></td><td class="r"><Money v={f.scoutingCollege + f.scoutingPro - f.season.scouting} sign /></td></tr>
                <tr class="office-total"><td>Staff and scouting together</td><td class="r"><Money v={opBudget} /></td><td class="r"><Money v={opSpent} /></td><td class="r"><Money v={opBudget - opSpent} sign /></td></tr>
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: '8px' }}>
            <KV rows={[
              ['College scouting', owner ? <Stepper id="fin-scout-college" value={f.scoutingCollege} steps={[0.5, 0.1]} min={0.5} max={8} onChange={v => act(st => { st.teams[st.userTeam].finance.scoutingCollege = v; })} /> : <span><Money v={f.scoutingCollege} /> <Pill>Set by the owner</Pill></span>],
              ['Pro scouting', owner ? <Stepper id="fin-scout-pro" value={f.scoutingPro} steps={[0.5, 0.1]} min={0.3} max={5} onChange={v => act(st => { st.teams[st.userTeam].finance.scoutingPro = v; })} /> : <span><Money v={f.scoutingPro} /> <Pill>Set by the owner</Pill></span>],
            ]} />
          </div>
          <Note>{owner ? 'As owner you set these. A larger scouting budget gives your scout more assignments and sharper reports; the new level applies from the next week.' : `${t.owner.name} sets the ticket price and the budgets. You can see every number but cannot change them.`}</Note>
        </Panel>

        <Panel title="Extension Information" right={<button id="fin-open-contracts" class="btn sm" onClick={() => go('contracts')}>Open contracts</button>}>
          <KV rows={[
            [`${cy + 1} league cap (projected)`, <Money v={leagueCap(s, cy + 1)} />],
            [`${cy + 1} cap committed`, <span><Money v={next.commitments} /> <span class="dim small">incl. {fmtMoney(next.deadMoney)} dead money</span></span>],
            [`${cy + 1} room before new deals`, <Money v={next.space} sign />],
            ['Contracts expiring', <span class="num">{d.exp.length} <span class="dim small">({d.exp.filter(e => e.faType === 'UFA').length} unrestricted)</span></span>],
            ['Franchise tag estimate', d.best ? <span><Money v={d.tagValue} /> <span class="dim small">for {d.best.pos} </span><PlayerLink id={d.best.id} short /></span> : <span class="dim">No candidate</span>],
            ['Fifth-year options open', d.options.length ? <span>{d.options.map(({ p, o }, i) => <span>{i ? ', ' : ''}<PlayerLink id={p.id} short /> {fmtMoney(o.value)}</span>)}</span> : <span class="dim">None</span>],
            ['Cap held by pending offers', <span><Money v={d.pending} /> this year{d.pendingNext ? <span>, <Money v={d.pendingNext} /> next year</span> : null}</span>],
          ]} />
          <Note>Money in an offer you have made is treated as spent until the player answers.</Note>
        </Panel>

        <LineTable title="Expenses" lines={fv.expenses} tot={fv.exp} last={last?.expenses} lastLabel={lastLabel} year={cy} />
        <LineTable title="Revenue" lines={fv.revenue} tot={fv.rev} last={last?.revenue} lastLabel={lastLabel} year={cy} />
      </div>
      <Note>{fv.early ? 'The books open with the first full week; projections appear once a week of business has been recorded.' : `Projected = year to date carried to the end of the ${cy} league year (March 10, ${cy + 1}) at the pace so far; gate and merchandise use the remaining home games. ${last ? '' : 'There is no closed year on the books yet, so the last-year column is empty.'} Hover a line for what it covers.`}</Note>
    </div>
  );
}
