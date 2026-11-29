import { useGame, goLink } from '../../store';
import { Panel, KV, Pill, Table, type Col } from '../../kit';
import type { OwnerGoal } from '../../../engine/types';
import { jobSecurity, jobSecurityLabel } from '../../../engine/owner';
import { fmtDate, fmtMoney } from '../../../engine/util';
import { OfficeNav, Note, Track, isOwnerGm } from './common';

const patienceLabel = (v: number) => (v >= 75 ? 'Very patient: gives a plan years to work' : v >= 55 ? 'Patient: wants progress, not miracles' : v >= 40 ? 'Average patience' : v >= 25 ? 'Impatient: expects results this season' : 'Very impatient: one bad year can cost you the job');
const spendingLabel = (v: number) => (v >= 75 ? 'Spends freely: cash budget well above the cap' : v >= 55 ? 'Willing to spend to win' : v >= 40 ? 'Spends about to the cap' : v >= 25 ? 'Careful with cash' : 'Tight-fisted: budget below the cap');
const meddlingLabel = (v: number) => (v >= 75 ? 'Hands-on: has opinions about coaches and stars' : v >= 55 ? 'Involved: speaks up on big decisions' : v >= 40 ? 'Occasionally weighs in' : v >= 25 ? 'Mostly leaves football to you' : 'Hands-off');
const secColor = (v: number) => (v >= 62 ? 'var(--good)' : v >= 45 ? 'var(--info)' : v >= 28 ? 'var(--warn)' : 'var(--bad)');

export function Owner() {
  const s = useGame(); const t = s.teams[s.userTeam]; const o = t.owner; const gm = s.gmProfile;
  const owner = isOwnerGm(s);
  const sec = jobSecurity(s);
  const msgs = s.inbox.filter(m => m.kind === 'owner').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const r = t.record; const gp = r.w + r.l + r.t;
  const goalCols: Col<OwnerGoal>[] = [
    { key: 'text', label: 'Goal', render: g => <span class="office-wrap">{g.text}</span>, sort: g => g.text },
    { key: 'due', label: 'Due', align: 'c', sort: g => g.byYear, render: g => <span class={g.byYear <= s.season ? 'warn' : ''}>{g.byYear <= s.season ? 'This season' : `${g.byYear} season`}</span> },
    { key: 'progress', label: 'Progress', render: g => g.progress || <span class="dim">Not started</span> },
    { key: 'status', label: 'Status', align: 'c', sort: g => g.status, render: g => <Pill kind={g.status === 'met' ? 'good' : g.status === 'failed' ? 'bad' : 'info'}>{g.status === 'met' ? 'Met' : g.status === 'failed' ? 'Failed' : 'Open'}</Pill> },
    { key: 'weight', label: 'Importance', align: 'c', sort: g => g.weight, title: 'How much this goal moves your job security', render: g => <span title={`Weight ${g.weight}`}>{g.weight >= 3 ? 'Critical' : g.weight >= 2 ? 'High' : g.weight >= 1.5 ? 'Medium' : 'Minor'}</span> },
    { key: 'swing', label: 'If met / failed', align: 'r', title: 'Points of job security gained when met or lost when failed', render: g => <span class="num"><span class="good">+{Math.round(9 * g.weight)}</span> / <span class="bad">-{Math.round(11 * g.weight)}</span></span> },
  ];
  const histCols: Col<typeof gm.history[number]>[] = [
    { key: 'season', label: 'Season', sort: h => h.season, render: h => h.season },
    { key: 'team', label: 'Team', render: h => s.teams[h.team]?.name ?? h.team },
    { key: 'rec', label: 'Record', align: 'c', render: h => `${h.w}-${h.l}${h.t ? '-' + h.t : ''}` },
    { key: 'po', label: 'Playoffs', render: h => h.playoff ?? <span class="dim">Missed</span> },
    { key: 'grade', label: 'Owner grade', align: 'c', render: h => h.ownerGrade ?? '-' },
  ];
  return (
    <div class="stack">
      <OfficeNav here="owner" links={['finances', 'accounting', 'personnel']} />
      {owner && <div class="speech" id="owner-is-you"><b>You own this club.</b> As owner and general manager you answer to nobody: you cannot be fired, the goals below are your own yardstick, and you set the ticket price and budgets yourself on the Finances page. {o.name} is listed as the previous owner's profile for the club's spending habits.</div>}
      <div class="grid cols-3">
        <Panel title="Owner">
          <div class="big bold" style={{ marginBottom: '6px' }}>{o.name}</div>
          <div class="office-meter">
            <span class="lbl">Patience</span><Track v={o.patience} color="var(--info)" /><span class="val num">{o.patience}</span>
            <span class="lbl">Spending</span><Track v={o.spending} color="var(--good)" /><span class="val num">{o.spending}</span>
            <span class="lbl">Involvement</span><Track v={o.meddling} color="var(--warn)" /><span class="val num">{o.meddling}</span>
          </div>
          <ul class="office-list" style={{ marginTop: '8px' }}>
            <li>{patienceLabel(o.patience)}.</li>
            <li>{spendingLabel(o.spending)} (this year's player cash budget: {fmtMoney(t.finance.cashBudget)}).</li>
            <li>{meddlingLabel(o.meddling)}.</li>
          </ul>
        </Panel>

        <Panel title="Job Security">
          <div class="row" style={{ alignItems: 'baseline' }}>
            <span class="office-bigstat" id="owner-security" style={{ color: secColor(sec) }}>{owner ? 'Owner' : jobSecurityLabel(sec)}</span>
            <span class="muted num">{sec} of 100</span>
          </div>
          <div style={{ margin: '8px 0' }}><Track v={sec} max={100} color={secColor(sec)} /></div>
          <div class="row small dim" style={{ justifyContent: 'space-between' }}><span>Hot Seat</span><span>Warm Seat 28</span><span>Stable 45</span><span>Secure 62</span><span>Untouchable 80</span></div>
          <Note>
            What moves it: every goal you meet adds security and every goal you miss takes away more than that (see the goals table). From the sixth game on, your win percentage counts too: {gp >= 6 ? `at ${r.w}-${r.l}${r.t ? '-' + r.t : ''} it is worth ${((r.w + r.t / 2) / gp - 0.5) * 40 >= 0 ? '+' : ''}${Math.round(((r.w + r.t / 2) / gp - 0.5) * 40)} points right now` : 'not yet counted'}. A patient owner and a strong reputation raise the starting point.
          </Note>
          <Note>{owner ? 'None of this can cost you the job.' : !s.settings.canBeFired ? 'You chose a career in which you cannot be fired; the rating is for information.' : `After the season ${o.name} reviews the year. Below 30 there is a real chance of being fired, and the less patient the owner the higher it is.`}</Note>
        </Panel>

        <Panel title="General Manager">
          <KV rows={[
            ['Name', gm.name],
            ['Role', owner ? 'Owner and general manager' : 'General manager'],
            ['Background', gm.background],
            ['Reputation', <div class="row tight"><div class="grow"><Track v={gm.reputation} color="var(--info)" /></div><span class="num">{gm.reputation}</span></div>],
            ['Hired', gm.hired],
            ['Contract', `${gm.contractYears} year${gm.contractYears === 1 ? '' : 's'} at ${fmtMoney(gm.salary, 2)}`],
            ['This season', `${r.w}-${r.l}${r.t ? '-' + r.t : ''}`],
          ]} />
        </Panel>
      </div>

      <Panel title={owner ? 'Club Goals' : `What ${o.name} Expects`} flush>
        <Table rows={t.goals} cols={goalCols} initialSort="due" desc={false} rowKey={g => g.id} empty="No goals have been set. New goals arrive after the season review." />
      </Panel>

      <div class="grid cols-2">
        <Panel title="Latest From the Owner">
          {msgs.length ? <div class="stack" style={{ gap: '8px' }}>
            {msgs.map(m => (
              <div class="speech" style={{ padding: '7px 10px' }}>
                <div class="row" style={{ justifyContent: 'space-between' }}>
                  <b>{m.subject}</b>
                  <span class="row tight"><span class="dim small">{fmtDate(m.date, false)}</span>{m.link && m.link.screen !== 'owner' && <button id={`owner-msg-${m.id}`} class="btn sm" onClick={() => goLink(m.link)}>Open related page</button>}</span>
                </div>
                <div class="small muted" style={{ marginTop: '3px' }}>{m.body}</div>
              </div>
            ))}
          </div> : <div class="dim">{o.name} has not written to you yet. Expect to hear from him after the season, and sooner if things go badly.</div>}
        </Panel>
        <Panel title="Your Record as General Manager" flush>
          <Table rows={gm.history.slice().reverse()} cols={histCols} plain empty="Your first season review comes the day after the Super Bowl." />
        </Panel>
      </div>
    </div>
  );
}
