import { useMemo, useState } from 'preact/hooks';
import type { Game, Player, Transaction } from '../../../engine/types';
import { go, store, useGame } from '../../store';
import { Panel, Rt, Pill, PlayerLink, TeamLink, Table, Select, view, posRank, type Col } from '../../kit';
import { fmtDate } from '../../../engine/util';
import { recordStr } from '../../../engine/standings';
import { irReturnsUsed, LIMITS } from '../../../engine/roster';
import { STATUS_LABEL } from './common';

// ------------------------------------------------------------------ injuries
const weeksText = (p: Player) => (p.inj?.seasonEnding ? 'Season' : p.inj?.weeksLeft != null ? (p.inj.weeksLeft <= 0 ? 'Ready' : String(p.inj.weeksLeft)) : '?');
const canReturn = (p: Player) => !!p.inj && !p.inj.seasonEnding && p.inj.canReturn !== false;

export function Injuries() {
  const s = useGame(); const v = store.version;
  const { mine, league } = useMemo(() => {
    const all = Object.values(s.players).filter(p => p.inj && p.team && p.status !== 'FA' && p.status !== 'RET');
    return { mine: all.filter(p => p.team === s.userTeam), league: all.filter(p => p.team !== s.userTeam).map(p => ({ p, v: view(p) })).filter(x => x.v.ovr >= 78) };
  }, [v]);
  const base: Col<Player>[] = [
    { key: 'pos', label: 'Pos', sort: p => posRank(p.pos), render: p => p.pos },
    { key: 'name', label: 'Name', sort: p => p.last, render: p => <PlayerLink id={p.id} /> },
    { key: 'ovr', label: 'OVR', align: 'r', sort: p => view(p).ovr, render: p => <Rt v={view(p).ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: p => view(p).schemeOvr, render: p => <Rt v={view(p).schemeOvr} /> },
    { key: 'inj', label: 'Injury', sort: p => p.inj!.desc, render: p => p.inj!.desc },
    { key: 'date', label: 'Since', sort: p => p.inj!.date ?? '', render: p => (p.inj!.date ? fmtDate(p.inj!.date, false) : <span class="dim">Before the season</span>) },
    { key: 'weeks', label: 'Weeks Left', align: 'r', sort: p => (p.inj!.seasonEnding ? 99 : p.inj!.weeksLeft ?? 50), render: p => <span class={p.inj!.seasonEnding ? 'bad' : (p.inj!.weeksLeft ?? 1) <= 0 ? 'good' : ''}>{weeksText(p)}</span> },
    { key: 'status', label: 'Roster Status', sort: p => p.status, render: p => STATUS_LABEL[p.status] ?? p.status },
    { key: 'ret', label: 'Can Return This Season?', sort: p => (canReturn(p) ? 1 : 0), render: p => (canReturn(p) ? <Pill kind="good">Yes</Pill> : <Pill kind="bad">No</Pill>) },
  ];
  const lg: Col<{ p: Player; v: ReturnType<typeof view> }>[] = [
    { key: 'team', label: 'Team', sort: x => x.p.team ?? '', render: x => <TeamLink id={x.p.team} /> },
    { key: 'pos', label: 'Pos', sort: x => posRank(x.p.pos), render: x => x.p.pos },
    { key: 'name', label: 'Name', sort: x => x.p.last, render: x => <PlayerLink id={x.p.id} /> },
    { key: 'ovr', label: 'OVR', align: 'r', sort: x => x.v.ovr, render: x => <Rt v={x.v.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: x => x.v.schemeOvr, render: x => <Rt v={x.v.schemeOvr} /> },
    { key: 'inj', label: 'Injury', sort: x => x.p.inj!.desc, render: x => x.p.inj!.desc },
    { key: 'weeks', label: 'Weeks Left', align: 'r', sort: x => (x.p.inj!.seasonEnding ? 99 : x.p.inj!.weeksLeft ?? 50), render: x => weeksText(x.p) },
    { key: 'status', label: 'Roster Status', sort: x => x.p.status, render: x => STATUS_LABEL[x.p.status] ?? x.p.status },
  ];
  return (
    <div class="stack">
      <Panel title={`${s.teams[s.userTeam].nick} Injury Report (${mine.length})`} right={<span class="small muted">Injured reserve returns used: {irReturnsUsed(s, s.userTeam)} of {LIMITS.irReturns} · <a class="link" onClick={() => go('roster')}>Manage on the Roster screen</a></span>} flush>
        <Table rows={mine} cols={base} initialSort="weeks" rowKey={p => p.id} empty="Nobody is injured." />
      </Panel>
      <Panel title={`Notable Injuries Around the League (${league.length})`} flush>
        <Table rows={league} cols={lg} initialSort="ovr" rowKey={x => x.p.id} max={60} empty="No notable injuries elsewhere." />
      </Panel>
    </div>
  );
}

// ------------------------------------------------------------------ schedule
const TYPE_LABEL: Record<string, string> = { WC: 'Wild Card', DIV: 'Divisional', CON: 'Conference Championship', SB: 'Super Bowl' };
export function Schedule() {
  const s = useGame(); const me = s.userTeam;
  const games = s.games.filter(g => g.home === me || g.away === me);
  const seasons = [...new Set(games.map(g => g.season))].sort((a, b) => b - a);
  const [season, setSeason] = useState(seasons.includes(s.season) ? s.season : seasons[0] ?? s.season);
  const list = games.filter(g => g.season === season).sort((a, b) => a.date.localeCompare(b.date));
  const reg = list.filter(g => g.type === 'REG'); const weeks = new Set(reg.map(g => g.week));
  const maxWeek = Math.max(0, ...reg.map(g => g.week)); let bye: number | null = null;
  for (let w = 1; w <= maxWeek; w++) if (!weeks.has(w)) bye = w;
  let w = 0, l = 0, t = 0;
  const rows: { g?: Game; week: number; rec?: string; res?: 'W' | 'L' | 'T' }[] = [];
  for (const g of list) {
    if (bye != null && g.type === 'REG' && g.week > bye && !rows.some(r => !r.g)) rows.push({ week: bye });
    let res: 'W' | 'L' | 'T' | undefined;
    if (g.played) { const mineS = g.home === me ? g.homeScore! : g.awayScore!, opp = g.home === me ? g.awayScore! : g.homeScore!; res = mineS > opp ? 'W' : mineS < opp ? 'L' : 'T'; if (res === 'W') w++; else if (res === 'L') l++; else t++; }
    rows.push({ g, week: g.week, res, rec: g.played ? recordStr({ w, l, t }) : undefined });
  }
  const next = list.find(g => !g.played);
  return (
    <Panel title={`${s.teams[me].name} Schedule`} right={seasons.length > 1 ? <span class="row tight"><label for="sched-season" class="muted small">Season</label><Select id="sched-season" value={season} options={seasons.map(y => ({ value: y, label: String(y) }))} onChange={setSeason} /></span> : <span class="muted small">{season} · bye week {bye ?? '-'}</span>} flush>
      <div class="scroll-x"><table class="t">
        <thead><tr><th>Week</th><th>Date</th><th>Opponent</th><th class="r">Opp. Record</th><th>Result</th><th class="r">Record After</th><th class="r">Attendance</th><th>Box Score</th></tr></thead>
        <tbody>
          {rows.map(r => {
            if (!r.g) return <tr class="group"><td>{r.week}</td><td colSpan={7}>Bye week</td></tr>;
            const g = r.g; const home = g.home === me; const opp = home ? g.away : g.home; const o = s.teams[opp];
            const my = home ? g.homeScore : g.awayScore, their = home ? g.awayScore : g.homeScore;
            return (
              <tr key={g.id} class={next === g ? 'sel' : ''}>
                <td>{g.type === 'REG' ? g.week : TYPE_LABEL[g.type] ?? g.type}</td>
                <td>{fmtDate(g.date)}{g.time ? <span class="dim"> {g.time}</span> : null}</td>
                <td>{home ? 'vs' : 'at'} <TeamLink id={opp} full /></td>
                <td class="r muted">{o ? recordStr(o.record) : ''}</td>
                <td>{g.played ? <><span class={`team-result ${r.res === 'W' ? 'good' : r.res === 'L' ? 'bad' : 'warn'}`}>{r.res}</span>{my}-{their}{g.ot ? ' (OT)' : ''}</> : next === g ? <Pill kind="info">Next game</Pill> : <span class="dim">Scheduled</span>}</td>
                <td class="r">{r.rec ?? ''}</td>
                <td class="r">{g.attendance && g.played ? g.attendance.toLocaleString('en-US') : ''}</td>
                <td>{g.played ? <a class="link" id={`box-${g.id}`} onClick={() => go('game', { id: g.id })}>Box score</a> : ''}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={8} class="dim" style={{ padding: '10px' }}>No games are scheduled for this season yet.</td></tr>}
        </tbody>
      </table></div>
    </Panel>
  );
}

// ------------------------------------------------------------------ team stats
type Row = { p: Player; st: Record<string, number> };
const n = (r: Row, k: string) => r.st[k] ?? 0;
const per = (a: number, b: number, d = 1) => (b ? (a / b).toFixed(d) : '-');
const passerRating = (r: Row) => {
  const att = n(r, 'att'); if (!att) return 0; const c = (x: number) => Math.max(0, Math.min(2.375, x));
  return ((c((n(r, 'cmp') / att - 0.3) * 5) + c((n(r, 'pyd') / att - 3) * 0.25) + c((n(r, 'ptd') / att) * 20) + c(2.375 - (n(r, 'int') / att) * 25)) / 6) * 100;
};
const numCol = (key: string, label: string, title?: string): Col<Row> => ({ key, label, title, align: 'r', sort: r => n(r, key), render: r => n(r, key) });
const calc = (key: string, label: string, f: (r: Row) => number, d = 1, title?: string): Col<Row> => ({ key, label, title, align: 'r', sort: f, render: r => { const x = f(r); return Number.isFinite(x) ? x.toFixed(d) : '-'; } });
const lead: Col<Row>[] = [
  { key: 'name', label: 'Name', sort: r => r.p.last, render: r => <PlayerLink id={r.p.id} /> },
  { key: 'pos', label: 'Pos', sort: r => posRank(r.p.pos), render: r => r.p.pos },
  numCol('g', 'G', 'Games'), numCol('gs', 'GS', 'Games started'),
];
const CATS: { title: string; has: (r: Row) => boolean; sort: string; cols: Col<Row>[] }[] = [
  { title: 'Passing', has: r => n(r, 'att') > 0, sort: 'pyd', cols: [numCol('cmp', 'Cmp'), numCol('att', 'Att'), calc('pct', 'Pct', r => (n(r, 'att') ? (n(r, 'cmp') / n(r, 'att')) * 100 : 0)), numCol('pyd', 'Yds'), calc('ypa', 'Y/A', r => (n(r, 'att') ? n(r, 'pyd') / n(r, 'att') : 0)), numCol('ptd', 'TD'), numCol('int', 'Int'), numCol('sk', 'Sacked'), calc('rate', 'Rating', passerRating, 1, 'Passer rating')] },
  { title: 'Rushing', has: r => n(r, 'car') > 0, sort: 'ryd', cols: [numCol('car', 'Car'), numCol('ryd', 'Yds'), calc('ypc', 'Avg', r => (n(r, 'car') ? n(r, 'ryd') / n(r, 'car') : 0)), numCol('rtd', 'TD'), calc('rypg', 'Yds/G', r => (n(r, 'g') ? n(r, 'ryd') / n(r, 'g') : 0)), numCol('fum', 'Fum'), numCol('fuml', 'Lost')] },
  { title: 'Receiving', has: r => n(r, 'tgt') > 0 || n(r, 'rec') > 0, sort: 'recyd', cols: [numCol('tgt', 'Tgt', 'Targets'), numCol('rec', 'Rec'), calc('cpct', 'Catch %', r => (n(r, 'tgt') ? (n(r, 'rec') / n(r, 'tgt')) * 100 : 0)), numCol('recyd', 'Yds'), calc('ypr', 'Avg', r => (n(r, 'rec') ? n(r, 'recyd') / n(r, 'rec') : 0)), numCol('rectd', 'TD'), calc('recpg', 'Yds/G', r => (n(r, 'g') ? n(r, 'recyd') / n(r, 'g') : 0))] },
  { title: 'Defense', has: r => ['EDGE', 'DT', 'LB', 'CB', 'S'].includes(r.p.pos) && n(r, 'snaps') > 0, sort: 'tkl', cols: [numCol('snaps', 'Snaps'), numCol('tkl', 'Tkl', 'Tackles'), numCol('tfl', 'TFL', 'Tackles for loss'), numCol('sacks', 'Sacks'), numCol('qbh', 'QB Hits'), numCol('ints', 'Int'), numCol('pd', 'PD', 'Passes defended'), numCol('ff', 'FF', 'Forced fumbles'), numCol('fr', 'FR', 'Fumble recoveries'), numCol('dtd', 'TD')] },
  { title: 'Offensive Line', has: r => ['OT', 'OG', 'C'].includes(r.p.pos) && n(r, 'snaps') > 0, sort: 'snaps', cols: [numCol('snaps', 'Snaps'), numCol('pressuresAllowed', 'Pressures Allowed'), numCol('sacksAllowed', 'Sacks Allowed'), calc('prate', 'Pressures per 100 Snaps', r => (n(r, 'snaps') ? (n(r, 'pressuresAllowed') / n(r, 'snaps')) * 100 : 0))] },
  { title: 'Kicking', has: r => n(r, 'fga') > 0 || n(r, 'xpa') > 0, sort: 'fgm', cols: [numCol('fgm', 'FGM'), numCol('fga', 'FGA'), calc('fgpct', 'FG %', r => (n(r, 'fga') ? (n(r, 'fgm') / n(r, 'fga')) * 100 : 0)), numCol('fgLong', 'Long'), numCol('xpm', 'XPM'), numCol('xpa', 'XPA'), calc('pts', 'Points', r => n(r, 'fgm') * 3 + n(r, 'xpm'), 0)] },
  { title: 'Punting', has: r => n(r, 'punts') > 0, sort: 'punts', cols: [numCol('punts', 'Punts'), numCol('puntyd', 'Yds'), calc('pavg', 'Avg', r => (n(r, 'punts') ? n(r, 'puntyd') / n(r, 'punts') : 0))] },
  { title: 'Returns', has: r => n(r, 'kr') > 0 || n(r, 'pr') > 0, sort: 'kryd', cols: [numCol('kr', 'KR', 'Kick returns'), numCol('kryd', 'KR Yds'), { key: 'kravg', label: 'KR Avg', align: 'r', render: r => per(n(r, 'kryd'), n(r, 'kr')) }, numCol('krtd', 'KR TD'), numCol('pr', 'PR', 'Punt returns'), numCol('pryd', 'PR Yds'), { key: 'pravg', label: 'PR Avg', align: 'r', render: r => per(n(r, 'pryd'), n(r, 'pr')) }, numCol('prtd', 'PR TD')] },
];

export function TeamStats() {
  const s = useGame(); const v = store.version;
  const mine = useMemo(() => Object.values(s.players).filter(p => p.team === s.userTeam), [v]);
  const seasons = useMemo(() => { const set = new Set<number>([s.season]); for (const p of mine) for (const k in p.stats) set.add(parseInt(k, 10)); return [...set].filter(Number.isFinite).sort((a, b) => b - a); }, [mine]);
  const [season, setSeason] = useState(seasons.includes(s.season) && mine.some(p => p.stats[String(s.season)]?.g) ? s.season : seasons.find(y => mine.some(p => p.stats[String(y)]?.g)) ?? s.season);
  const [po, setPo] = useState(false);
  const key = po ? `${season}P` : String(season);
  const rows: Row[] = mine.filter(p => p.stats[key]?.g).map(p => ({ p, st: p.stats[key] }));
  return (
    <div class="stack">
      <Panel title="Team Statistics">
        <div class="team-filters">
          <span><label for="ts-season">Season</label><Select id="ts-season" value={season} options={seasons.map(y => ({ value: y, label: String(y) }))} onChange={setSeason} /></span>
          <span class="row tight">
            <button id="ts-reg" class={`btn ${!po ? 'primary' : ''}`} onClick={() => setPo(false)}>Regular season</button>
            <button id="ts-po" class={`btn ${po ? 'primary' : ''}`} onClick={() => setPo(true)}>Playoffs</button>
          </span>
          <span class="dim small">Players currently on the club; numbers include games for a previous club in the same season.</span>
        </div>
      </Panel>
      {!rows.length && <Panel><div class="dim">No {po ? 'playoff' : 'regular season'} games played in {season}.</div></Panel>}
      {rows.length > 0 && <div class="grid cols-2">
        {CATS.map(c => { const r = rows.filter(c.has); return r.length ? <Panel title={c.title} flush><Table key={key + c.title} rows={r} cols={[...lead, ...c.cols]} initialSort={c.sort} rowKey={x => x.p.id} plain /></Panel> : null; })}
      </div>}
    </div>
  );
}

// ------------------------------------------------------------------ transactions log
const KIND_LABEL: Record<string, string> = { sign: 'Signing', release: 'Release', trade: 'Trade', ir: 'Injured reserve', activate: 'Activation', ps: 'Practice squad', promote: 'Promotion', claim: 'Waiver claim', suspension: 'Suspension', extension: 'Extension', tag: 'Tag or tender', draft: 'Draft', 'fa-sign': 'Free agent signing', restructure: 'Restructure', option: 'Contract option' };
export const kindLabel = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/-/g, ' ');
export function txCols(showTeam: boolean): Col<Transaction>[] {
  const c: Col<Transaction>[] = [
    { key: 'date', label: 'Date', sort: t => t.date, render: t => fmtDate(t.date, false) },
    { key: 'kind', label: 'Type', sort: t => kindLabel(t.kind), render: t => <Pill>{kindLabel(t.kind)}</Pill> },
    { key: 'text', label: 'Transaction', render: t => <span style={{ whiteSpace: 'normal' }}>{t.text}</span> },
    { key: 'pl', label: 'Players', render: t => <span class="row tight">{(t.pids ?? []).filter(id => G_has(id)).slice(0, 4).map(id => <PlayerLink id={id} short />)}</span> },
  ];
  if (showTeam) c.splice(1, 0, { key: 'team', label: 'Team', sort: t => t.team ?? '', render: t => <TeamLink id={t.team} /> });
  return c;
}
const G_has = (id: string) => !!store.game?.players[id] || !!store.game?.prospects[id];

export function TransactionsLog() {
  const s = useGame(); const [kind, setKind] = useState('all');
  const all = s.transactions.filter(t => t.team === s.userTeam);
  const kinds = [...new Set(all.map(t => t.kind))].sort();
  const rows = all.filter(t => kind === 'all' || t.kind === kind).map((t, i) => ({ t, i })).sort((a, b) => b.t.date.localeCompare(a.t.date) || b.i - a.i).map(x => x.t);
  return (
    <Panel title={`${s.teams[s.userTeam].nick} Transactions (${rows.length})`} right={<span class="row tight"><label for="tx-kind" class="muted small">Type</label><Select id="tx-kind" value={kind} options={[{ value: 'all', label: 'All types' }, ...kinds.map(k => ({ value: k, label: kindLabel(k) }))]} onChange={setKind} /></span>} flush>
      <Table key={kind} rows={rows} cols={txCols(false)} max={150} empty="No transactions yet." />
    </Panel>
  );
}
