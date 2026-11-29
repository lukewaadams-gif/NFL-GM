// The Manager's Office: a fixed layout of panels. Each panel is its own component in OFFICE_LAYOUT so they can become swappable later.
import type { ComponentType } from 'preact';
import { useMemo } from 'preact/hooks';
import { useGame, go } from '../../store';
import { Panel, Table, KV, Rt, Bar, Money, Pill, PlayerLink, TeamLink, view, type Col } from '../../kit';
import { fmtDate } from '../../../engine/util';
import { divisionStandings, recordStr, type StandRow } from '../../../engine/standings';
import { jobSecurity, jobSecurityLabel, financeTotals } from '../../../engine/owner';
import { teamCapSummary } from '../../../engine/cap';
import { starters, teamUnitRatings } from '../../../engine/depth';
import { nextEvents } from '../../../engine/calendar';
import { nextGame } from '../../../engine/season';
import { teamChemistry } from '../../../engine/morale';
import type { Player } from '../../../engine/types';
import { LineScore } from './scores';
import { fmtN, fmtTime, gameLabel, MARKET_LABEL, ownerTraits, pct3, seasonGames, shortDate, statSeason, streakStr, ver } from './util';

function LastGame() {
  const s = useGame();
  const g = seasonGames(s).filter(x => x.played && (x.home === s.userTeam || x.away === s.userTeam)).pop();
  if (!g) return <Panel title="Your Last Game"><span class="dim">No games played yet this season.</span></Panel>;
  const mine = g.home === s.userTeam ? g.homeScore! : g.awayScore!, theirs = g.home === s.userTeam ? g.awayScore! : g.homeScore!;
  return (
    <Panel title="Your Last Game" right={<Pill kind={mine > theirs ? 'good' : mine < theirs ? 'bad' : 'warn'}>{mine > theirs ? 'Win' : mine < theirs ? 'Loss' : 'Tie'}</Pill>}>
      <div class="muted small" style={{ marginBottom: '4px' }}>{gameLabel(g)} · {fmtDate(g.date)}</div>
      <LineScore g={g} />
      <div class="row" style={{ marginTop: '8px' }}>
        {g.box?.potg && s.players[g.box.potg] && <span class="grow small"><span class="muted">Player of the game: </span><PlayerLink id={g.box.potg} /></span>}
        <button class="btn sm" id="office-open-boxscore" onClick={() => go('game', { id: g.id })}>Open box score</button>
      </div>
    </Panel>
  );
}

function NextGame() {
  const s = useGame(); const g = nextGame(s);
  const units = useMemo(() => (g ? { [g.home]: teamUnitRatings(s, g.home), [g.away]: teamUnitRatings(s, g.away) } : null), [g?.id, ver()]);
  const events = nextEvents(s, 4);
  const agenda = events.length > 0 && (
    <div style={{ marginTop: '8px' }}>
      <div class="muted small bold">Coming up</div>
      <KV rows={events.map(e => [fmtDate(e.date, false), <span class={e.deadline ? 'warn' : ''}>{e.label}</span>] as [any, any])} />
    </div>
  );
  if (!g || !units) return <Panel title="Next Game"><span class="dim">No game is scheduled.</span>{agenda}</Panel>;
  const opp = g.home === s.userTeam ? g.away : g.home; const o = s.teams[opp]; const me = units[s.userTeam], them = units[opp];
  const row = (label: string, a: number, b: number) => <tr><td class="muted">{label}</td><td class="r"><Rt v={a} /></td><td class="r"><Rt v={b} /></td></tr>;
  return (
    <Panel title="Next Game" right={<span class="muted small">{gameLabel(g)}</span>}>
      <div class="big bold">{g.home === s.userTeam ? 'vs' : 'at'} <TeamLink id={opp} full /> <span class="muted small">({recordStr(o.record)}, {o.conf} {o.div})</span></div>
      <div class="muted small">{fmtDate(g.date)}{g.time ? ` · ${fmtTime(g.time)}` : ''} · {g.home === s.userTeam ? 'Home' : 'Away'}</div>
      <table class="t plain" style={{ marginTop: '6px' }}>
        <thead><tr><th>Unit rating</th><th class="r">{s.userTeam}</th><th class="r">{opp}</th></tr></thead>
        <tbody>
          {row('Offense', me.offense, them.offense)}{row('Passing game', me.passOff, them.passOff)}{row('Running game', me.runOff, them.runOff)}
          {row('Defense', me.defense, them.defense)}{row('Pass rush', me.passRush, them.passRush)}{row('Coverage', me.coverage, them.coverage)}{row('Overall', me.overall, them.overall)}
        </tbody>
      </table>
      {agenda}
    </Panel>
  );
}

function InboxPreview() {
  const s = useGame(); const list = s.inbox.slice(0, 12); const unread = s.inbox.filter(m => !m.read).length;
  return (
    <Panel title="Inbox" flush right={<><span class="muted small">{unread} unread</span><button class="btn sm" id="office-open-inbox" onClick={() => go('inbox')}>Open News & Mail</button></>}>
      {list.map(m => (
        <button class={`home-mailrow ${m.read ? '' : 'unread'}`} key={m.id} title={m.read ? 'Read' : 'Unread'} onClick={() => go('inbox', { id: m.id })}>
          <span class={`home-dot ${m.read ? 'off' : ''}`} />
          <span class="dim small num">{shortDate(m.date)}</span>
          <span class="subj">{m.important && <span class="warn">! </span>}{m.subject} <span class="dim small" style={{ fontWeight: 400 }}>— {m.from}</span></span>
        </button>
      ))}
      {!list.length && <div class="dim" style={{ padding: '10px' }}>No messages yet.</div>}
    </Panel>
  );
}

function DivisionStandings() {
  const s = useGame(); const t = s.teams[s.userTeam];
  const rows = divisionStandings(s, t.conf, t.div);
  const cols: Col<StandRow>[] = [
    { key: 'team', label: 'Team', render: r => <TeamLink id={r.id} full /> },
    { key: 'w', label: 'W', align: 'r', render: r => r.w }, { key: 'l', label: 'L', align: 'r', render: r => r.l }, { key: 't', label: 'T', align: 'r', render: r => r.t },
    { key: 'pct', label: 'Pct', align: 'r', render: r => pct3(r.pct) },
    { key: 'pf', label: 'PF', align: 'r', render: r => r.pf }, { key: 'pa', label: 'PA', align: 'r', render: r => r.pa },
    { key: 'div', label: 'Div', align: 'r', render: r => { const x = s.teams[r.id].record; return `${x.divW}-${x.divL}`; } },
    { key: 'strk', label: 'Streak', align: 'r', render: r => streakStr(s.teams[r.id].record.streak) },
  ];
  return <Panel title={`${t.conf} ${t.div}`} flush right={<button class="btn sm" id="office-open-standings" onClick={() => go('standings')}>Full standings</button>}><Table rows={rows} cols={cols} selected={r => r.id === s.userTeam} rowKey={r => r.id} /></Panel>;
}

function keyStat(p: Player, season: number): string {
  const l = p.stats[String(season)] ?? {}; const n = (k: string) => fmtN(l[k] ?? 0);
  switch (p.pos) {
    case 'QB': return `${n('pyd')} yds, ${n('ptd')} TD, ${n('int')} INT`;
    case 'RB': case 'FB': return `${n('ryd')} rush yds, ${n('rtd')} TD`;
    case 'WR': case 'TE': return `${n('rec')} rec, ${n('recyd')} yds, ${n('rectd')} TD`;
    case 'OT': case 'OG': case 'C': return `${n('gs')} starts`;
    case 'EDGE': case 'DT': case 'LB': return `${n('tkl')} tkl, ${n('sacks')} sacks`;
    case 'CB': case 'S': return `${n('tkl')} tkl, ${n('ints')} INT, ${n('pd')} PD`;
    case 'K': return `${n('fgm')} of ${n('fga')} FG`;
    case 'P': return l.punts ? `${((l.puntyd ?? 0) / l.punts).toFixed(1)} yd avg` : '0 punts';
    default: return `${n('g')} games`;
  }
}
interface SnapRow { slot: string; p: Player; ovr: number; sch: number; stat: string; unit: string }
function RosterSnapshot() {
  const s = useGame(); const season = statSeason(s);
  const rows = useMemo(() => {
    const lu = starters(s, s.userTeam); const d34 = lu.front === '3-4'; const out: SnapRow[] = [];
    const add = (unit: string, slot: string, p: Player | null | undefined) => { if (!p) return; const v = view(p); out.push({ unit, slot, p, ovr: v.ovr, sch: v.schemeOvr, stat: keyStat(p, season) }); };
    add('Offense', 'QB', lu.QB[0]); add('Offense', 'RB', lu.RB[0]); lu.WR.slice(0, 3).forEach((p, i) => add('Offense', `WR${i + 1}`, p)); add('Offense', 'TE', lu.TE[0]);
    ['LT', 'LG', 'C', 'RG', 'RT'].forEach((sl, i) => add('Offense', sl, lu.OL[i]));
    lu.EDGE.slice(0, 2).forEach(p => add('Defense', 'EDGE', p)); lu.DT.slice(0, d34 ? 3 : 2).forEach(p => add('Defense', 'DT', p)); lu.LB.slice(0, d34 ? 2 : 3).forEach(p => add('Defense', 'LB', p));
    lu.CB.slice(0, 2).forEach(p => add('Defense', 'CB', p)); lu.S.slice(0, 2).forEach(p => add('Defense', 'S', p));
    add('Special teams', 'K', lu.K); add('Special teams', 'P', lu.P);
    return out;
  }, [ver()]);
  const units = ['Offense', 'Defense', 'Special teams'];
  return (
    <Panel title="Team Roster: Starters" flush right={<><span class="muted small">{season} statistics</span><button class="btn sm" id="office-open-depth" onClick={() => go('depth')}>Depth chart</button></>}>
      <div class="scroll-x"><table class="t">
        <thead><tr><th>Pos</th><th>Player</th><th class="r">Age</th><th class="r" title="Overall rating">OVR</th><th class="r" title="Rating in your scheme">SCH</th><th>Key statistic</th></tr></thead>
        <tbody>{units.map(u => [
          <tr class="group"><td colSpan={6}>{u}</td></tr>,
          ...rows.filter(r => r.unit === u).map(r => <tr><td class="muted">{r.slot}</td><td><PlayerLink id={r.p.id} /></td><td class="r">{Math.floor(r.p.age)}</td><td class="r"><Rt v={r.ovr} /></td><td class="r"><Rt v={r.sch} /></td><td class="muted">{r.stat}</td></tr>),
        ])}</tbody>
      </table></div>
    </Panel>
  );
}

function TopPlayers() {
  const s = useGame();
  const rows = useMemo(() => Object.values(s.players).filter(p => p.team === s.userTeam && p.status !== 'PS' && p.status !== 'RET').map(p => ({ p, v: view(p) })).sort((a, b) => b.v.ovr - a.v.ovr).slice(0, 10), [ver()]);
  type R = typeof rows[number];
  const cols: Col<R>[] = [
    { key: 'pos', label: 'Pos', render: r => <span class="muted">{r.p.pos}</span> },
    { key: 'name', label: 'Player', render: r => <PlayerLink id={r.p.id} /> },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => Math.floor(r.p.age) },
    { key: 'ovr', label: 'OVR', title: 'Overall rating', align: 'r', sort: r => r.v.ovr, render: r => <Rt v={r.v.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: r => r.v.schemeOvr, render: r => <Rt v={r.v.schemeOvr} /> },
    { key: 'pot', label: 'POT', title: 'Potential', align: 'r', sort: r => r.v.pot, render: r => <Rt v={r.v.pot} dim /> },
    { key: 'apy', label: 'Per year', align: 'r', sort: r => r.p.contract?.apy ?? 0, render: r => <Money v={r.p.contract?.apy} /> },
  ];
  return <Panel title="Team Top Players" flush right={<button class="btn sm" id="office-open-roster" onClick={() => go('roster')}>Roster</button>}><Table rows={rows} cols={cols} rowKey={r => r.p.id} /></Panel>;
}

function Finances() {
  const s = useGame(); const t = s.teams[s.userTeam]; const f = t.finance;
  const cap = useMemo(() => teamCapSummary(s, s.userTeam), [ver()]);
  const tot = financeTotals(f); const spent = f.season.playerCash; const over = spent > f.cashBudget;
  return (
    <Panel title="Team Finances" right={<button class="btn sm" id="office-open-finances" onClick={() => go('finances')}>Finances</button>}>
      <KV rows={[
        ['Owner', <><b>{t.owner.name}</b><div class="muted small">{ownerTraits(t.owner).join(' · ')}</div></>],
        [`Cap space (${cap.year})`, <><Money v={cap.space} sign /> <span class="dim small">of <Money v={cap.limit} /></span></>],
        ['Player cash budget', <Money v={f.cashBudget} />],
        ['Player cash spent', <><span class={over ? 'bad' : ''}><Money v={spent} /></span><div style={{ marginTop: '3px' }}><Bar v={spent} max={Math.max(f.cashBudget, 1)} color={over ? 'var(--bad)' : 'var(--info)'} /></div></>],
        ['Season revenue', <Money v={tot.revenue} />],
        ['Season profit', <Money v={tot.profit} sign />],
        ['Fan interest', <><span class="num">{f.fanInterest}</span> <span class="dim small">of 100</span><div style={{ marginTop: '3px' }}><Bar v={f.fanInterest} max={100} /></div></>],
        ['Market size', <>{MARKET_LABEL[t.market] ?? t.market} <span class="dim small">({t.market} of 5)</span></>],
      ]} />
    </Panel>
  );
}

function Injuries() {
  const s = useGame();
  const rows = useMemo(() => Object.values(s.players).filter(p => p.team === s.userTeam && p.inj), [ver()]);
  const left = (p: Player) => (p.inj!.seasonEnding ? 99 : p.inj!.weeksLeft ?? 0);
  const cols: Col<Player>[] = [
    { key: 'pos', label: 'Pos', render: p => <span class="muted">{p.pos}</span> },
    { key: 'name', label: 'Player', render: p => <PlayerLink id={p.id} /> },
    { key: 'inj', label: 'Injury', render: p => p.inj!.desc },
    { key: 'out', label: 'Out', align: 'r', sort: left, render: p => (p.inj!.seasonEnding ? <span class="bad">Season</span> : p.inj!.weeksLeft ? `${p.inj!.weeksLeft} wk` : 'Day to day') },
    { key: 'st', label: 'List', render: p => (p.status === 'IR' ? <Pill kind="bad">Injured reserve</Pill> : p.status === 'PUP' ? <Pill kind="warn">PUP</Pill> : <span class="dim">Active roster</span>) },
  ];
  return <Panel title="Team Injuries" flush right={<button class="btn sm" id="office-open-injuries" onClick={() => go('injuries')}>Injury report</button>}><Table rows={rows} cols={cols} initialSort="out" rowKey={p => p.id} empty="Nobody is injured." maxHeight={260} /></Panel>;
}

function OwnerGoals() {
  const s = useGame(); const t = s.teams[s.userTeam];
  return (
    <Panel title="Owner Goals" flush right={<button class="btn sm" id="office-open-owner" onClick={() => go('owner')}>Owner</button>}>
      <div class="scroll-x"><table class="t plain">
        <thead><tr><th>Goal</th><th class="r">By</th><th>Progress</th><th>Status</th></tr></thead>
        <tbody>
          {t.goals.map(g => <tr key={g.id}><td style={{ whiteSpace: 'normal' }}>{g.text}</td><td class="r">{g.byYear}</td><td class="muted" style={{ whiteSpace: 'normal' }}>{g.progress || '-'}</td><td><Pill kind={g.status === 'met' ? 'good' : g.status === 'failed' ? 'bad' : 'info'}>{g.status === 'met' ? 'Met' : g.status === 'failed' ? 'Failed' : 'Open'}</Pill></td></tr>)}
          {!t.goals.length && <tr><td colSpan={4} class="dim" style={{ padding: '10px' }}>The owner has not set any goals.</td></tr>}
        </tbody>
      </table></div>
    </Panel>
  );
}

function GmInfo() {
  const s = useGame(); const gm = s.gmProfile; const sec = jobSecurity(s);
  const car = gm.history.reduce((a, h) => ({ w: a.w + h.w, l: a.l + h.l, t: a.t + h.t }), { w: 0, l: 0, t: 0 });
  const now = s.teams[s.userTeam].record; const live = !gm.history.some(h => h.season === s.season);
  const total = live ? { w: car.w + now.w, l: car.l + now.l, t: car.t + now.t } : car;
  const owner = s.settings.role === 'OWNER_GM';
  return (
    <Panel title="General Manager" right={<button class="btn sm" id="office-open-gmhistory" onClick={() => go('gmhistory')}>Career history</button>}>
      <KV rows={[
        ['Name', <b>{gm.name}</b>],
        ['Age', gm.age],
        ['Background', gm.background],
        ['Role', owner ? 'Owner and general manager' : `General manager since ${gm.hired}`],
        ['Reputation', <><Rt v={gm.reputation} /> <span class="dim small">of 99</span></>],
        ['Job security', owner ? 'You own the club' : <><b>{jobSecurityLabel(sec)}</b> <span class="dim small">({sec} of 100)</span><div style={{ marginTop: '3px' }}><Bar v={sec} max={100} /></div></>],
        ['Career record', `${recordStr(total)} over ${gm.history.length + (live ? 1 : 0)} season${gm.history.length + (live ? 1 : 0) === 1 ? '' : 's'}`],
        ['Locker room chemistry', <><span class="num">{teamChemistry(s, s.userTeam)}</span> <span class="dim small">of 100</span></>],
      ]} />
    </Panel>
  );
}

const LINKS: [string, string][] = [['depth', 'Depth Chart'], ['roster', 'Roster'], ['salaries', 'Salaries & Cap'], ['contracts', 'Contracts'], ['freeagents', 'Free Agents'], ['trade', 'Initiate Trade'], ['tradepending', 'Pending Trades'], ['scouting', 'Scouting'], ['board', 'My Draft Board'], ['personnel', 'Personnel'], ['scores', 'Scores & Schedule'], ['leaders', 'League Leaders'], ['leaguetx', 'League Transactions'], ['options', 'Manager Options']];
function QuickLinks() {
  return <Panel title="Quick Links"><div class="home-quick">{LINKS.map(([id, label]) => <button class="btn" id={`office-link-${id}`} onClick={() => go(id)}>{label}</button>)}</div></Panel>;
}

function Headlines() {
  const s = useGame(); const list = s.news.slice(0, 6);
  return (
    <Panel title="League Headlines" flush right={<button class="btn sm" id="office-open-news" onClick={() => go('news')}>All league news</button>}>
      {list.map(n => (
        <div class="home-news" key={n.id}>
          <div><a class="link bold" onClick={() => go('news', { item: n.id })}>{n.headline}</a></div>
          <div class="dim small">{fmtDate(n.date, false)}{n.team ? <> · <TeamLink id={n.team} /></> : null}</div>
        </div>
      ))}
      {!list.length && <div class="dim" style={{ padding: '10px' }}>No news yet.</div>}
    </Panel>
  );
}

/** The office layout: three columns, each an ordered list of panels. Swap, move or replace entries to rearrange the office. */
export interface OfficePanel { id: string; title: string; C: ComponentType }
export const OFFICE_PANELS: Record<string, OfficePanel> = Object.fromEntries(([
  ['lastGame', 'Your Last Game', LastGame], ['nextGame', 'Next Game', NextGame], ['inbox', 'Inbox', InboxPreview], ['standings', 'Standings', DivisionStandings],
  ['roster', 'Team Roster', RosterSnapshot], ['topPlayers', 'Team Top Players', TopPlayers], ['finances', 'Team Finances', Finances], ['injuries', 'Team Injuries', Injuries],
  ['goals', 'Owner Goals', OwnerGoals], ['gm', 'General Manager', GmInfo], ['links', 'Quick Links', QuickLinks], ['headlines', 'League Headlines', Headlines],
] as [string, string, ComponentType][]).map(([id, title, C]) => [id, { id, title, C }]));
export const OFFICE_LAYOUT: string[][] = [
  ['lastGame', 'nextGame', 'standings', 'injuries', 'links'],
  ['inbox', 'roster', 'headlines'],
  ['gm', 'goals', 'finances', 'topPlayers'],
];

export function Office() {
  useGame();
  return (
    <div class="home-office">
      {OFFICE_LAYOUT.map((colIds, i) => <div class="stack" key={i}>{colIds.map(id => { const P = OFFICE_PANELS[id]; return P ? <P.C key={id} /> : null; })}</div>)}
    </div>
  );
}
