import { useMemo } from 'preact/hooks';
import { useGame } from '../../store';
import { Panel, Money, Pill } from '../../kit';
import { financeTotals } from '../../../engine/owner';
import { OfficeNav, Note, financeView, isOwnerGm, version, type FinLine } from './common';

export function Accounting() {
  const s = useGame(); const t = s.teams[s.userTeam]; const f = t.finance;
  const fv = useMemo(() => financeView(s, t), [version()]);
  const tot = financeTotals(f); const last = fv.last; const y = fv.year;
  const dash = <span class="dim">-</span>;
  const line = (l: FinLine) => (
    <tr><td class="office-indent">{l.label}</td><td class="r">{dash}</td><td class="r"><Money v={l.ytd} d={2} /></td><td class="r"><Money v={l.proj} d={2} /></td><td class="r"><Money v={l.next} d={2} /></td><td class="why small">{l.why}</td></tr>
  );
  const profitProj = fv.rev.proj - fv.exp.proj, profitNext = fv.rev.next - fv.exp.next;
  return (
    <div class="stack">
      <OfficeNav here="accounting" />
      <Panel title={`Accounting Sheet: ${t.name}`} right={<Pill>{isOwnerGm(s) ? 'Read-only ledger; change prices and budgets on Finances' : 'Read-only'}</Pill>} flush>
        <div class="scroll-x">
          <table class="t office-sheet">
            <thead><tr><th>Account</th><th class="r">{last ? last.year : 'Last year'}</th><th class="r">{y} to date</th><th class="r">{y} projected</th><th class="r">{y + 1} estimate</th><th>What it is</th></tr></thead>
            <tbody>
              <tr class="office-head"><td colSpan={6}>Budget</td></tr>
              <tr><td class="office-indent">Player cash budget</td><td class="r">{dash}</td><td class="r"><Money v={f.cashBudget} d={2} /></td><td class="r"><Money v={f.cashBudget} d={2} /></td><td class="r"><Money v={fv.nextBudget} d={2} /></td><td class="why small">The most cash the owner will pay players in a year. It follows the league cap and how freely the owner spends.</td></tr>
              <tr><td class="office-indent">Coaches and staff budget</td><td class="r">{dash}</td><td class="r"><Money v={f.staffBudget} d={2} /></td><td class="r"><Money v={f.staffBudget} d={2} /></td><td class="r"><Money v={f.staffBudget} d={2} /></td><td class="why small">The owner's guide for the salaries of the people you hire. Assistants are paid on top of it.</td></tr>
              <tr><td class="office-indent">Scouting budget</td><td class="r">{dash}</td><td class="r"><Money v={f.scoutingCollege + f.scoutingPro} d={2} /></td><td class="r"><Money v={f.scoutingCollege + f.scoutingPro} d={2} /></td><td class="r"><Money v={f.scoutingCollege + f.scoutingPro} d={2} /></td><td class="why small">College ({f.scoutingCollege.toFixed(1)}) plus pro ({f.scoutingPro.toFixed(1)}) scouting.</td></tr>

              <tr class="office-head"><td colSpan={6}>Revenue</td></tr>
              {fv.revenue.map(line)}
              <tr class="office-sub"><td><b>Total revenue</b></td><td class="r"><Money v={last?.revenue} d={2} /></td><td class="r"><b><Money v={tot.revenue} d={2} /></b></td><td class="r"><b><Money v={fv.rev.proj} d={2} /></b></td><td class="r"><b><Money v={fv.rev.next} d={2} /></b></td><td class="why small" /></tr>

              <tr class="office-head"><td colSpan={6}>Expenses</td></tr>
              {fv.expenses.map(line)}
              <tr class="office-sub"><td><b>Total expenses</b></td><td class="r"><Money v={last?.expenses} d={2} /></td><td class="r"><b><Money v={tot.expenses} d={2} /></b></td><td class="r"><b><Money v={fv.exp.proj} d={2} /></b></td><td class="r"><b><Money v={fv.exp.next} d={2} /></b></td><td class="why small" /></tr>

              <tr class="office-total"><td>Season profit / loss</td><td class="r"><Money v={last?.profit} d={2} sign /></td><td class="r"><Money v={tot.profit} d={2} sign /></td><td class="r"><Money v={profitProj} d={2} sign /></td><td class="r"><Money v={profitNext} d={2} sign /></td><td class="why small">Revenue minus expenses. The owner watches this line.</td></tr>
            </tbody>
          </table>
        </div>
      </Panel>
      <div class="grid cols-2">
        <Panel title="How to read the columns">
          <ul class="office-list">
            <li><b>{last ? last.year : 'Last year'}</b>: the closed books. Only the totals are kept once a year is closed{last ? '' : '; no year has been closed yet'}.</li>
            <li><b>{y} to date</b>: money actually received and paid since the books opened ({fv.elapsed} of {fv.total} days of this league year).</li>
            <li><b>{y} projected</b>: {fv.early ? 'appears after the first full week of business.' : 'the year to date carried to the close of the league year at the pace so far; gate and merchandise use the home games still to be played.'}</li>
            <li><b>{y + 1} estimate</b>: a full twelve months at current prices and salaries, with player cash from the contracts already signed for {y + 1}. Playoff money is not assumed.</li>
          </ul>
        </Panel>
        <Panel title="Closed Years" flush>
          <div class="scroll-x">
            <table class="t plain">
              <thead><tr><th>Year</th><th class="r">Revenue</th><th class="r">Expenses</th><th class="r">Profit / loss</th><th class="r">Home attendance</th></tr></thead>
              <tbody>
                {f.history.slice().reverse().map(h => <tr><td>{h.year}</td><td class="r"><Money v={h.revenue} /></td><td class="r"><Money v={h.expenses} /></td><td class="r"><Money v={h.profit} sign /></td><td class="r num">{h.attendance.toLocaleString('en-US')}</td></tr>)}
                {!f.history.length && <tr><td colSpan={5} class="dim" style={{ padding: '10px' }}>The first year closes when the new league year starts on March 10.</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
      <Note>All figures are in millions of dollars.</Note>
    </div>
  );
}
