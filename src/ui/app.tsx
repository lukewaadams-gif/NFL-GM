import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { store, useGame, go, goBack, goFwd, act, notify, toast, saveGame, exportSave, goPlayer, goLink } from './store';
import { advanceDay, blocker, nextGame } from '../engine/season';
import { nextEvents } from '../engine/calendar';
import { addDays, fmtDate } from '../engine/util';
import { recordStr } from '../engine/standings';
import type { GameState } from '../engine/types';
import { SCREENS } from './screens';
import { Modal } from './kit';

export interface NavTab { id: string; label: string; subs: { id: string; label: string }[] }
export const NAV: NavTab[] = [
  { id: 'HOME', label: 'Home', subs: [{ id: 'home', label: "Manager's Office" }, { id: 'inbox', label: 'News & Mail' }, { id: 'gmhistory', label: 'History' }, { id: 'options', label: 'Manager Options' }] },
  { id: 'TEAM', label: 'Team', subs: [{ id: 'depth', label: 'Depth Chart' }, { id: 'roster', label: 'Roster' }, { id: 'injuries', label: 'Injuries' }, { id: 'schedule', label: 'Schedule' }, { id: 'teamstats', label: 'Stats' }, { id: 'transactions', label: 'Transactions Log' }] },
  { id: 'OFFICE', label: 'Front Office', subs: [{ id: 'finances', label: 'Finances' }, { id: 'owner', label: 'Owner' }, { id: 'accounting', label: 'Accounting' }, { id: 'salaries', label: 'Salaries & Cap' }, { id: 'contracts', label: 'Contracts' }, { id: 'personnel', label: 'Personnel' }] },
  { id: 'MOVES', label: 'Transactions', subs: [{ id: 'players', label: 'Players' }, { id: 'freeagents', label: 'Free Agents' }, { id: 'waivers', label: 'Waiver Wire' }, { id: 'trade', label: 'Initiate Trade' }, { id: 'shop', label: 'Shop a Player' }, { id: 'tradepending', label: 'Pending' }, { id: 'tradelog', label: 'Trade Log' }] },
  { id: 'SCOUT', label: 'Scouting', subs: [{ id: 'scouting', label: 'Assignments' }, { id: 'watch', label: 'Watch List' }, { id: 'prospects', label: 'Prospects' }, { id: 'board', label: 'My Board' }, { id: 'draft', label: 'Draft Room' }] },
  { id: 'LEAGUE', label: 'League', subs: [{ id: 'standings', label: 'Standings' }, { id: 'scores', label: 'Scores & Schedule' }, { id: 'leaders', label: 'Leaders' }, { id: 'teams', label: 'Teams' }, { id: 'news', label: 'League News' }, { id: 'leaguetx', label: 'Transactions' }] },
];
// detail screens belong to a tab for highlighting purposes
const DETAIL_TAB: Record<string, string> = { player: 'TEAM', prospect: 'SCOUT', coach: 'OFFICE', team: 'LEAGUE', game: 'LEAGUE', contract: 'OFFICE' };
const tabOf = (screen: string) => NAV.find(t => t.subs.some(x => x.id === screen))?.id ?? DETAIL_TAB[screen] ?? 'HOME';

/** Team colours can be very dark; lift the accent until it reads on the dark background. */
function accentFor(s: GameState) {
  const cols = s.teams[s.userTeam].colors;
  const lum = (hex: string) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; };
  const sat = (hex: string) => { const n = parseInt(hex.slice(1), 16); const r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx ? (mx - mn) / mx : 0; };
  const valid = cols.filter(c => /^#[0-9a-f]{6}$/i.test(c));
  let c = valid.find(x => sat(x) > 0.35 && lum(x) < 0.8) ?? valid[0] ?? '#2f9e6b';
  if (sat(c) < 0.15) c = '#5a6b78';
  else { let n = 0; while (lum(c) < 0.3 && n++ < 12) c = lift(c); }
  return { accent: c, accent2: mix(c, '#000000', 0.35), on: lum(c) > 0.6 ? '#101418' : '#ffffff' };
}
/** Brighten a colour while keeping its hue and saturation. */
function lift(hex: string) { const n = parseInt(hex.slice(1), 16); const ch = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => Math.min(255, Math.round(v * 1.18 + 10))); return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join(''); }
function mix(a: string, b: string, t: number) { const p = (h: string) => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }; const x = p(a), y = p(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); }

// ---------------------------------------------------------------- simulation control
let running = false, cancel = false;
/** Advance day by day until `until` (exclusive), yielding to the browser so the page stays responsive. Stops on the user's sim stops. */
export function simulate(until: string, label: string) {
  if (running) return; const s = store.game!; const b = blocker(s);
  if (b) { toast(b); const link = s.draft && !s.draft.done ? { screen: 'draft' } : s.gmProfile.fired ? { screen: 'fired' } : { screen: 'roster' }; goLink(link); return; }
  running = true; cancel = false; s.stop = null; store.busy = label; notify();
  const step = () => {
    const t0 = performance.now(); let stopped: string | null = null;
    while (performance.now() - t0 < 60 && s.date < until && s.phase !== 'DONE') {
      const bl = blocker(s); if (bl) { stopped = bl; break; }
      advanceDay(s);
      if (s.stop) { stopped = (s.stop as any).reason; break; }
      if (cancel) { stopped = 'Stopped.'; break; }
    }
    store.busy = `${label} — ${fmtDate(s.date)}`;
    if (stopped || s.date >= until || s.phase === 'DONE') {
      running = false; store.busy = null; const link = (s.stop as any)?.link; if (stopped && stopped !== 'Stopped.') toast(stopped);
      void saveGame('auto'); notify(); if (link) goLink(link); else if (s.gmProfile.fired) go('fired'); else if (s.draft && !s.draft.done) go('draft'); return;
    }
    notify(); setTimeout(step, 0);
  };
  setTimeout(step, 0);
}
export const stopSim = () => { cancel = true; };

function continueLabel(s: GameState): { big: string; small: string } {
  if (s.phase === 'DONE') return { big: 'Finished', small: 'End of the prototype' };
  const g = s.games.find(x => x.date === s.date && !x.played && (x.home === s.userTeam || x.away === s.userTeam));
  if (g) return { big: 'Play Game', small: `${g.home === s.userTeam ? 'vs' : 'at'} ${s.teams[g.home === s.userTeam ? g.away : g.home].nick}` };
  const ev = s.calendar.find(c => c.date === s.date);
  return { big: 'Continue', small: ev ? ev.label : 'Finish today' };
}

function PlayMenu({ onClose }: { onClose: () => void }) {
  const s = useGame(); const [date, setDate] = useState(addDays(s.date, 7));
  const run = (until: string, label: string) => { onClose(); simulate(until, label); };
  const ng = nextGame(s);
  return (
    <div class="menu" style={{ right: 0, top: '100%' }}>
      <button onClick={() => run(addDays(s.date, 1), 'Finishing today')}>Finish today</button>
      {ng && <><div class="mh">Next game</div><button onClick={() => run(addDays(ng.date, 1), 'Simulating to the next game')}>Play through {fmtDate(ng.date)}: {ng.home === s.userTeam ? 'vs' : 'at'} {s.teams[ng.home === s.userTeam ? ng.away : ng.home].nick}</button></>}
      <div class="mh">Simulate until</div>
      <button onClick={() => run(addDays(s.date, 7), 'Simulating one week')}>… next week</button>
      <button onClick={() => run(addDays(s.date, 30), 'Simulating one month')}>… next month</button>
      <div class="row" style={{ padding: '4px 12px' }}><label for="sim-date">… a date</label><input id="sim-date" type="text" value={date} style={{ width: '110px' }} onInput={e => setDate((e.target as HTMLInputElement).value)} /><button class="btn sm" style={{ width: 'auto' }} disabled={!/^\d{4}-\d\d-\d\d$/.test(date) || date <= s.date} onClick={() => run(date, 'Simulating')}>Go</button></div>
      <div class="mh">Simulate to event</div>
      {nextEvents(s, 9).map(e => <button onClick={() => run(e.date, `Simulating to ${e.label}`)}>{e.date.slice(5).replace('-', '/')}/{e.date.slice(0, 4)}: {e.label}</button>)}
    </div>
  );
}

function Search() {
  const s = useGame(); const [q, setQ] = useState(''); const ref = useRef<HTMLInputElement>(null);
  const hits = q.length >= 2 ? [...Object.values(s.players).filter(p => p.status !== 'RET' && p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.ovr - a.ovr).slice(0, 10).map(p => ({ id: p.id, label: `${p.name} — ${p.pos}, ${p.team ?? 'FA'}`, kind: 'player' })),
    ...Object.values(s.prospects).filter(p => p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 5).map(p => ({ id: p.id, label: `${p.name} — ${p.pos}, ${p.school} (prospect)`, kind: 'prospect' })),
    ...Object.values(s.coaches).filter(c => c.name.toLowerCase().includes(q.toLowerCase())).slice(0, 4).map(c => ({ id: c.id, label: `${c.name} — coach`, kind: 'coach' }))] : [];
  return (
    <div style={{ position: 'relative' }}>
      <input id="global-search" ref={ref} type="search" placeholder="Search players, prospects, coaches" value={q} style={{ width: '250px', maxWidth: '60vw' }} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      {hits.length > 0 && <div class="menu" style={{ right: 0, top: '100%' }}>{hits.map(h => <button onClick={() => { setQ(''); if (h.kind === 'player') goPlayer(h.id); else go(h.kind, { id: h.id }); }}>{h.label}</button>)}</div>}
    </div>
  );
}

export function App() {
  const s = useGame(); const [menu, setMenu] = useState(false); const [fileMenu, setFileMenu] = useState(false);
  useEffect(() => { const a = accentFor(s); const r = document.documentElement.style; r.setProperty('--accent', a.accent); r.setProperty('--accent2', a.accent2); r.setProperty('--on-accent', a.on); }, [s.userTeam]);
  const route = store.route; const tab = tabOf(route.screen); const nav = NAV.find(t => t.id === tab)!;
  const Screen: ComponentType<any> = SCREENS[route.screen] ?? Missing;
  const t = s.teams[s.userTeam]; const unread = s.inbox.filter(m => !m.read).length; const cl = continueLabel(s);
  const agenda = s.calendar.filter(c => c.date >= s.date).slice(0, 3); const ng = nextGame(s);
  const pend = s.trades.filter(p => p.status === 'pending' && p.to === s.userTeam).length;
  return (
    <>
      <div class="topbar">
        <button class="iconbtn" aria-label="Back" disabled={!store.back.length} onClick={goBack}>◀</button>
        <button class="iconbtn" aria-label="Forward" disabled={!store.fwd.length} onClick={goFwd}>▶</button>
        <span class="brand">NFL GM</span>
        <div style={{ position: 'relative' }}>
          <button class="iconbtn" onClick={() => setFileMenu(v => !v)}>File ▾</button>
          {fileMenu && <div class="menu" style={{ left: 0, top: '100%' }} onMouseLeave={() => setFileMenu(false)}>
            <button onClick={() => { setFileMenu(false); void saveGame('auto').then(ok => toast(ok ? 'Game saved in this browser' : 'Could not save in this browser')); }}>Save game</button>
            {!import.meta.env.VITE_HOSTED && <button onClick={() => { setFileMenu(false); exportSave(); }}>Download save file</button>}
            <button onClick={() => { setFileMenu(false); go('options'); }}>Manager options</button>
            <button onClick={() => { setFileMenu(false); store.game = null; notify(); }}>Quit to start screen</button>
          </div>}
        </div>
        <button class="iconbtn" onClick={() => go('inbox')}>Inbox{unread > 0 && <span class="badge" style={{ marginLeft: '5px' }}>{unread}</span>}</button>
        {pend > 0 && <button class="iconbtn" onClick={() => go('tradepending')}>Trade offers<span class="badge" style={{ marginLeft: '5px' }}>{pend}</span></button>}
        <span class="spacer" />
        <div class="ctx num"><div>{phaseLabel(s)} | {fmtDate(s.date)}</div><div>{t.name} {recordStr(t.record)}</div></div>
        <Search />
      </div>
      <div class="header">
        <div>
          <div class="title">{t.name}</div>
          <div class="sub">{recordStr(t.record)} · {t.conf} {t.div} · General Manager {s.gmProfile.name}</div>
        </div>
        <div class="agenda">
          <span>Today</span><b>{agenda.find(a => a.date === s.date)?.label ?? (s.games.some(g => g.date === s.date && !g.played && (g.home === s.userTeam || g.away === s.userTeam)) ? 'Game day' : 'No game')}</b>
          {ng && <><span>Next game</span><b>{fmtDate(ng.date, false)} {ng.home === s.userTeam ? 'vs' : 'at'} {s.teams[ng.home === s.userTeam ? ng.away : ng.home].nick}</b></>}
          {agenda.filter(a => a.date > s.date).slice(0, 2).map(a => <><span>{fmtDate(a.date, false)}</span><b>{a.label}</b></>)}
        </div>
        <div style={{ position: 'relative', display: 'flex', gap: '4px' }}>
          <button class="continue" disabled={s.phase === 'DONE' || !!store.busy} onClick={() => simulate(addDays(s.date, 1), 'Finishing today')}><div class="big">{cl.big}</div><div class="small">{cl.small}</div></button>
          <button class="continue" style={{ minWidth: 0, padding: '8px 12px' }} aria-label="More simulation options" disabled={s.phase === 'DONE' || !!store.busy} onClick={() => setMenu(v => !v)}><div class="big">▾</div></button>
          {menu && <PlayMenu onClose={() => setMenu(false)} />}
        </div>
      </div>
      <nav class="tabs" aria-label="Main">
        {NAV.map(n => <button class={`tab ${n.id === tab ? 'on' : ''}`} onClick={() => go(n.subs[0].id)}>{n.label}{n.id === 'HOME' && unread > 0 && <span class="badge">{unread}</span>}</button>)}
      </nav>
      <nav class="tabs sub" aria-label="Section">
        {nav.subs.map(x => <button class={`tab ${x.id === route.screen ? 'on' : ''}`} onClick={() => go(x.id)}>{x.label}</button>)}
      </nav>
      <main class="main" id="main-scroll" onClick={() => { if (menu) setMenu(false); }}>
        <Screen {...route.params} key={route.screen + JSON.stringify(route.params)} />
      </main>
      {store.busy && <div class="modal-bg" style={{ alignItems: 'center' }}><div class="modal" style={{ width: 'min(420px, 100%)' }}><div class="pb center"><h3 style={{ fontSize: '22px', marginBottom: '8px' }}>{store.busy}</h3><button class="btn" onClick={stopSim}>Stop</button></div></div></div>}
      {store.toast && <div class="toast" role="status">{store.toast}</div>}
    </>
  );
}
const PH: Record<string, string> = { REGULAR: 'Regular Season', PLAYOFFS: 'Playoffs', POSTSEASON: 'Offseason', TAGS: 'Tag Window', FREE_AGENCY: 'Free Agency', PRE_DRAFT: 'Pre-Draft', DRAFT: 'Draft', POST_DRAFT: 'Post-Draft', CAMP: 'Training Camp', DONE: 'Complete' };
const phaseLabel = (s: GameState) => `${s.season} ${PH[s.phase] ?? s.phase}${s.phase === 'REGULAR' && s.week ? `, Week ${s.week}` : ''}`;
function Missing() { return <div class="panel"><div class="pb">This screen is not built yet: <b>{store.route.screen}</b>.</div></div>; }
export { Modal, act };
