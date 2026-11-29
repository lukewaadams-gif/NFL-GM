// Draft Room: countdown before the draft, the live draft in four areas, then grades, undrafted free agents and results.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { GameState, Prospect, Player, DraftPick, Pos, PosGroup, TradeProposal } from '../../../engine/types';
import { POS_GROUPS, GROUP_OF, ALL_POS } from '../../../engine/types';
import * as D from '../../../engine/draft';
import * as T from '../../../engine/trade';
import { finishDraft } from '../../../engine/season';
import { scoutReport, ACC_LABEL } from '../../../engine/scouting';
import { nextDraftSeason, teamPlayers, STARTERS } from '../../../engine/value';
import { rookieContract, capHit, teamCapSummary, playerCapHit } from '../../../engine/cap';
import { eventDate } from '../../../engine/calendar';
import { daysBetween, addDays, fmtDate, fmtHt, leagueYear } from '../../../engine/util';
import { useGame, act, toast, go, store } from '../../store';
import { Panel, Table, Rt, Money, Pill, Bar, PlayerLink, TeamLink, CoachLink, Select, view, posRank, type Col } from '../../kit';
import { ORD, AssetLine, pickParam } from './common';

const avail = (p: Prospect) => !p.drafted && p.declared !== false;
const ST = (p: Pos) => p === 'K' || p === 'P' || p === 'LS';
const onClock = (s: GameState): DraftPick | null => (s.draft && !s.draft.done ? s.draft.order[s.draft.current] ?? null : null);
const CLOCK_SECONDS = 120;
const clock = { key: '', left: CLOCK_SECONDS };   // survives a visit to the trade screen; the draft waits while the user is away

/** Offers about the pick on the clock are requested once per pick. */
function askForOffers(st: GameState, already: boolean) {
  const k = onClock(st); if (!k || k.owner !== st.userTeam) return;
  const flag = `uiDraftOffers_${st.draft!.season}_${st.draft!.current}`;
  if (st.flags[flag]) return; st.flags[flag] = true;
  if (!already && st.settings.auto.trades !== 'staff') D.aiDraftTradeOffers(st);
}
function rookieCost(s: GameState, k: DraftPick, index: number): number {
  const n = k.pick ?? index + 1; const c = rookieContract(s, n, k.season, k.round); return capHit(c, k.season);
}
function commentary(s: GameState, e: { pick: number; pid: string; note?: string; team: string }): string {
  const pr = s.prospects[e.pid]; const parts: string[] = [];
  if (e.note === 'auto') parts.push('Taken from your board by your staff.'); else if (e.note) parts.push(e.note.replace(/\.?$/, '.'));
  if (pr) {
    const cr = pr.consensusRank;
    if (cr == null) parts.push('He was not on the media board.');
    else if (e.pick - cr > 12 + e.pick * 0.25) parts.push(`The media had him No. ${cr}: a slide that ends here.`);
    else if (cr - e.pick > 12 + e.pick * 0.3) parts.push(`A reach by the media board, which had him No. ${cr}.`);
    else parts.push(`About where the media expected him (No. ${cr}).`);
  }
  return parts.join(' ');
}
const NEED_WORD = (n: number) => (n >= 70 ? 'High' : n >= 55 ? 'Medium' : n >= 40 ? 'Low' : 'Set');
const NEED_KIND = (n: number) => (n >= 70 ? 'bad' : n >= 55 ? 'warn' : 'dim');

function NeedsPanel({ s }: { s: GameState }) {
  const team = s.teams[s.userTeam];
  const data = useMemo(() => {
    const roster = teamPlayers(s, s.userTeam).filter(p => p.status === 'A' || p.status === 'IR').map(p => ({ p, sch: view(p).schemeOvr }));
    return POS_GROUPS.map(g => {
      const poss = ALL_POS.filter(p => GROUP_OF[p] === g && STARTERS[p] > 0);
      const need = Math.max(0, ...poss.map(p => team.needs?.[p] ?? 0));
      const starters = poss.flatMap(pos => roster.filter(r => r.p.pos === pos).sort((a, b) => b.sch - a.sch).slice(0, STARTERS[pos]));
      const worst = poss.slice().sort((a, b) => (team.needs?.[b] ?? 0) - (team.needs?.[a] ?? 0))[0];
      return { g, need, starters, worst };
    });
  }, [store.version]);
  return (
    <Panel title="Needs and current starters" flush>
      <table class="t plain deals-needs">
        <thead><tr><th>Group</th><th>Need</th><th>Starters (rating in your scheme)</th></tr></thead>
        <tbody>{data.map(r => <tr><td><b>{r.g}</b></td><td><span class={NEED_KIND(r.need)}>{NEED_WORD(r.need)}</span>{r.need >= 55 && r.worst && <span class="dim small"> {r.worst}</span>}</td>
          <td class="deals-wrap">{r.starters.length ? r.starters.map((x, i) => <span class="nowrap">{i > 0 && ', '}<span class="dim">{x.p.pos}</span> <PlayerLink id={x.p.id} short /> <Rt v={x.sch} /></span>) : <span class="bad">Nobody</span>}</td></tr>)}</tbody>
      </table>
    </Panel>
  );
}

function ProspectCard({ s, p }: { s: GameState; p: Prospect }) {
  const v = view(p); const sv = s.scouting.views[p.id]; const bi = s.scouting.board.indexOf(p.id);
  return (
    <div class="stack" style={{ gap: '6px' }}>
      <div class="row"><span class="deals-cardname"><PlayerLink id={p.id} /></span><Pill>{p.pos}</Pill><span class="muted">{p.school} ({p.conf})</span>{s.scouting.dnd.includes(p.id) && <Pill kind="bad">Do not draft</Pill>}</div>
      <div class="deals-cardgrid">
        <span class="muted">Overall</span><b><Rt v={v.ovr} /></b><span class="muted">In your scheme</span><b><Rt v={v.schemeOvr} /></b><span class="muted">Potential</span><b><Rt v={v.pot} /></b>
        <span class="muted">Scouting accuracy</span><b>{ACC_LABEL(v.acc)}</b><span class="muted">Your board</span><b>{bi >= 0 ? `No. ${bi + 1}` : 'Not ranked'}</b><span class="muted">Media board</span><b>{p.consensusRank ? `No. ${p.consensusRank}` : 'Not ranked'}</b>
        <span class="muted">Class, age</span><b>{p.classYear}, {Math.floor(p.age)}</b><span class="muted">Height, weight</span><b>{fmtHt(p.ht)}, {p.wt ?? '-'} lb</b><span class="muted">Forty-yard dash</span><b>{p.combine?.done && p.combine.forty ? p.combine.forty.toFixed(2) : 'Not timed'}</b>
        <span class="muted">Medical grade</span><b>{sv?.medicalGrade ?? 'No visit'}</b><span class="muted">Character</span><b class={sv?.characterFlag ? 'bad' : ''}>{sv?.characterFlag == null ? 'No visit' : sv.characterFlag ? 'Concern' : 'Clean'}</b><span /><span />
      </div>
      <div class="speech">{scoutReport(s, p)}</div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- before the draft
function PreDraft({ s }: { s: GameState }) {
  const season = nextDraftSeason(s); const date = eventDate(s, 'draft'); const days = daysBetween(s.date, date);
  const picks = s.picks.filter(k => k.owner === s.userTeam && k.season === season && !k.used).sort((a, b) => a.round - b.round || (a.pick ?? 999) - (b.pick ?? 999));
  const known = date !== '9999-12-31' && days >= 0;
  return (
    <div class="grid cols-3">
      <Panel title={`${season} NFL Draft`}>
        {known ? <><div class="deals-count">{days}</div><div class="muted center">{days === 0 ? 'The draft opens today. Press Continue to start it.' : `${days === 1 ? 'day' : 'days'} until the draft opens on ${fmtDate(date)}`}</div></> : <div class="muted">The date of the next draft has not been set.</div>}
        <div class="muted" style={{ marginTop: '10px' }}>The Draft Room opens when the draft starts. Until then, set your scouting assignments, build your board and use your pre-draft visits. The draft order is fixed once the season and the playoffs are over.</div>
        <div class="row" style={{ marginTop: '10px' }}><button class="btn" onClick={() => go('board')}>Open my board</button><button class="btn" onClick={() => go('prospects')}>Open the prospect list</button><button class="btn" onClick={() => go('scouting')}>Open assignments</button></div>
      </Panel>
      <div class="col-span-2">
        <Panel title={`Your picks in the ${season} draft (${picks.length})`} flush>
          <table class="t">
            <thead><tr><th>Round</th><th>Original club</th><th class="r">Pick</th><th>Condition</th><th /></tr></thead>
            <tbody>
              {picks.map(k => <tr><td>{ORD[k.round]} round{k.comp ? ' (compensatory)' : ''}</td><td><TeamLink id={k.orig} full />{k.orig !== s.userTeam && <span class="dim small"> acquired in a trade</span>}</td><td class="r">{k.pick != null ? `No. ${k.pick}` : <span class="dim">Set after the season</span>}</td><td>{k.condition?.text ?? <span class="dim">None</span>}</td>
                <td><button class="btn sm" onClick={() => go('shop', { pick: pickParam(k) })}>Shop this pick</button></td></tr>)}
              {!picks.length && <tr><td colSpan={5} class="dim" style={{ padding: '10px' }}>You own no picks in this draft.</td></tr>}
            </tbody>
          </table>
        </Panel>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- live draft
function LiveDraft({ s }: { s: GameState }) {
  const d = s.draft!; const user = s.userTeam; const k = d.order[d.current]; const mine = k.owner === user;
  const [sel, setSel] = useState<string | null>(null);
  const [mode, setMode] = useState<'board' | 'media'>('board');
  const [group, setGroup] = useState<PosGroup | 'ALL'>('ALL');
  const [limit, setLimit] = useState(60);
  const [running, setRunning] = useState(false);
  const [, tick] = useState(0);
  const pickNo = k.pick ?? d.current + 1;

  useEffect(() => { if (mine && !s.flags[`uiDraftOffers_${d.season}_${d.current}`]) act(st => askForOffers(st, false)); }, [d.current]);

  const report = (r: D.AdvanceResult) => {
    if (r.trades.length) toast(r.trades[r.trades.length - 1]);
    else if (r.stopped === 'offer') toast('A club has made you an offer for a pick. See "Trade offers".');
  };
  const simOne = () => { const r = act(st => { const res = D.advanceDraft(st); askForOffers(st, res.stopped === 'user'); return res; }); report(r); };
  const simToMine = () => { setRunning(false); const r = act(st => { st.draft!.paused = false; const res = D.advanceDraft(st, { untilUserPick: true }); askForOffers(st, res.stopped === 'user'); return res; }); report(r); if (r.stopped === 'user') toast('You are on the clock.'); };
  const autoPick = () => { const e = act(st => D.autoDraftUserPick(st)); if (e) { toast(`Your staff selected ${s.players[e.pid]?.name ?? 'a player'}.`); setSel(null); } else toast('Your club is not on the clock.'); };
  const draftHim = (id: string) => { const r = act(st => D.makePick(st, id)); if (!r.ok) toast(r.reason ?? 'The pick could not be made.'); else { toast(`You selected ${s.players[id]?.name ?? 'your player'}.`); setSel(null); } };
  const pause = () => { setRunning(false); act(st => { st.draft!.paused = !st.draft!.paused; }); };

  // run the other clubs' picks one at a time until the user is up
  useEffect(() => {
    if (!running) return; if (mine || d.paused) { setRunning(false); return; }
    const t = setTimeout(simOne, 650); return () => clearTimeout(t);
  }, [running, d.current, d.paused]);

  // the user's clock
  const clockOn = s.settings.draftClock && mine;
  const key = `${d.season}:${d.current}`;
  if (clockOn && clock.key !== key) { clock.key = key; clock.left = CLOCK_SECONDS; }
  useEffect(() => {
    if (!clockOn || d.paused) return;
    const t = setInterval(() => {
      clock.left = Math.max(0, clock.left - 1); tick(x => x + 1);
      if (clock.left <= 0) { clearInterval(t); const e = act(st => D.autoDraftUserPick(st)); if (e) toast(`Time ran out. Your staff selected ${store.game?.players[e.pid]?.name ?? 'a player'} from your board.`); }
    }, 1000);
    return () => clearInterval(t);
  }, [clockOn, d.paused, d.current]);

  const pool = useMemo(() => {
    const all = Object.values(s.prospects).filter(avail);
    const byMedia = (a: Prospect, b: Prospect) => (a.consensusRank ?? 9999) - (b.consensusRank ?? 9999) || b.mediaGrade - a.mediaGrade;
    const bi = new Map(s.scouting.board.map((id, i) => [id, i] as const));
    const board = all.filter(p => bi.has(p.id)).sort((a, b) => bi.get(a.id)! - bi.get(b.id)!);
    const rest = all.filter(p => !bi.has(p.id)).sort(byMedia);
    return { all, board: [...board, ...rest], media: all.slice().sort(byMedia), bi };
  }, [store.version]);
  const list = (mode === 'board' ? pool.board : pool.media).filter(p => group === 'ALL' || GROUP_OF[p.pos] === group);
  const selP = sel && s.prospects[sel] && avail(s.prospects[sel]) ? s.prospects[sel] : null;
  const shownP = selP ?? (mine ? list[0] ?? null : null);

  const recs = useMemo(() => {
    if (!mine) return null;
    const dnd = new Set(s.scouting.dnd); const team = s.teams[user];
    const cands = pool.all.filter(p => !dnd.has(p.id) && !(ST(p.pos) && k.round < 5)).map(p => ({ p, v: view(p) }));
    const scoutPick = cands.slice().sort((a, b) => (b.v.ovr * 0.45 + b.v.pot * 0.55) - (a.v.ovr * 0.45 + a.v.pot * 0.55))[0];
    const needs = team.needs ?? {}; const needPos = ALL_POS.filter(p => STARTERS[p] > 0 && !ST(p)).sort((a, b) => (needs[b] ?? 0) - (needs[a] ?? 0)).slice(0, 4).filter(p => (needs[p] ?? 0) >= 45);
    const coachPick = cands.filter(c => needPos.includes(c.p.pos)).sort((a, b) => b.v.schemeOvr - a.v.schemeOvr)[0] ?? cands.slice().sort((a, b) => b.v.schemeOvr - a.v.schemeOvr)[0];
    return { scoutPick, coachPick };
  }, [mine, d.current, store.version]);
  const scout = s.teams[user].scout ? s.staff[s.teams[user].scout!] : undefined;

  const upcoming = d.order.slice(d.current + 1, d.current + 13);
  const myPicks = d.order.map((p, i) => ({ p, i })).filter(x => x.i >= d.current && x.p.owner === user);
  const costs = useMemo(() => myPicks.map(x => rookieCost(s, x.p, x.i)), [d.current, store.version]);
  const space = useMemo(() => teamCapSummary(s, user, leagueYear(s.date)).space, [store.version]);
  const offers = s.trades.filter(t => t.status === 'pending' && t.to === user);
  const recent = d.log.slice(-10).reverse();
  const mm = `${Math.floor(clock.left / 60)}:${String(clock.left % 60).padStart(2, '0')}`;

  return (
    <div class="stack">
      <Panel>
        <div class="deals-strip">
          <div class={`deals-onclock ${mine ? 'mine' : ''}`}>
            <div class="small muted">On the clock · round {k.round}, pick {pickNo}</div>
            <div class="deals-clockteam">{mine ? 'Your pick' : <TeamLink id={k.owner} full />}</div>
            {clockOn && <div class={`deals-timer ${clock.left <= 20 ? 'bad' : ''}`} id="draft-timer">{d.paused ? `Paused at ${mm}` : mm}</div>}
          </div>
          <div class="deals-next">
            <div class="small muted">Next {upcoming.length} picks</div>
            <div class="row tight">{upcoming.map((p, i) => <span class={`deals-chip ${p.owner === user ? 'mine' : ''}`} title={`Round ${p.round}, pick ${p.pick ?? d.current + 2 + i}: ${s.teams[p.owner].name}`}><span class="dim">{p.pick ?? d.current + 2 + i}</span> {p.owner}</span>)}{!upcoming.length && <span class="dim">This is the last pick.</span>}</div>
          </div>
          <div class="row">
            <button class="btn" id="draft-sim-one" disabled={mine} title={mine ? 'You are on the clock: make your pick or auto-draft it' : undefined} onClick={simOne}>Sim one pick</button>
            <button class="btn" id="draft-sim-mine" disabled={mine} onClick={simToMine}>Sim to my next pick</button>
            <button class="btn" id="draft-run" disabled={mine || running} onClick={() => { act(st => { st.draft!.paused = false; }); setRunning(true); }}>Run pick by pick</button>
            <button class="btn" id="draft-auto" disabled={!mine} onClick={autoPick}>Auto-draft this pick from my board</button>
            <button class="btn" id="draft-pause" onClick={pause}>{d.paused ? 'Resume' : 'Pause'}</button>
            {mine && <button class="btn" id="draft-shop" onClick={() => go('shop', { pick: pickParam(k) })}>Shop this pick</button>}
          </div>
        </div>
      </Panel>
      <div class="deals-draftgrid">
        <Panel title="Best available" flush right={<div class="row tight">
          <Select id="draft-order" title="Order" value={mode} onChange={setMode} options={[{ value: 'board', label: 'My board' }, { value: 'media', label: 'Media consensus' }]} />
          <Select id="draft-group" title="Position" value={group} onChange={setGroup} options={[{ value: 'ALL' as const, label: 'All positions' }, ...POS_GROUPS.map(g => ({ value: g, label: g }))]} /></div>}>
          <div class="scroll-x" style={{ maxHeight: '640px', overflowY: 'auto' }}>
            <table class="t">
              <thead><tr><th class="r" title={mode === 'board' ? 'Rank on your board' : 'Media consensus rank'}>{mode === 'board' ? 'Board' : 'Media'}</th><th>Prospect</th><th>Pos</th><th>School</th><th class="r">OVR</th><th class="r" title="Rating in your scheme">SCH</th><th class="r">POT</th></tr></thead>
              <tbody>
                {list.slice(0, limit).map(p => { const v = view(p); const b = pool.bi.get(p.id); return (
                  <tr key={p.id} class={shownP?.id === p.id ? 'sel' : ''} style={{ cursor: 'pointer' }} onClick={() => setSel(p.id)}>
                    <td class="r">{mode === 'board' ? (b != null ? b + 1 : <span class="dim">-</span>) : (p.consensusRank ?? <span class="dim">-</span>)}</td>
                    <td><b>{p.name}</b>{s.scouting.dnd.includes(p.id) && <span class="bad small"> DND</span>}{s.scouting.watch.includes(p.id) && <span class="warn small"> ★</span>}</td><td>{p.pos}</td><td>{p.school}</td>
                    <td class="r"><Rt v={v.ovr} /></td><td class="r"><Rt v={v.schemeOvr} /></td><td class="r"><Rt v={v.pot} dim /></td>
                  </tr>); })}
                {!list.length && <tr><td colSpan={7} class="dim" style={{ padding: '10px' }}>Nobody left at this position.</td></tr>}
              </tbody>
            </table>
            {list.length > limit && <div class="row" style={{ padding: '6px' }}><button class="btn sm" onClick={() => setLimit(l => l + 60)}>Show more ({list.length - limit} more)</button></div>}
          </div>
          {mode === 'board' && !s.scouting.board.length && <div class="dim small" style={{ padding: '6px 10px' }}>Your board is empty, so this is the media order. Build a board under Scouting, My Board.</div>}
        </Panel>
        <div class="stack">
          {offers.length > 0 && <Panel title={`Trade offers (${offers.length})`}>
            {offers.map(o => <OfferRow s={s} o={o} key={o.id} />)}
            <div class="dim small">The draft waits while you look at an offer. Offers about a pick expire when that pick is made.</div>
          </Panel>}
          <Panel title={mine ? `On the clock: ${s.teams[user].name}` : `On the clock: ${s.teams[k.owner].name}`}>
            {mine && recs && <div class="grid cols-2" style={{ gap: '8px', marginBottom: '10px' }}>
              {recs.scoutPick && <div class="deals-rec"><div class="small muted">Head scout {scout?.name ?? ''} recommends</div><div><span class="muted">{recs.scoutPick.p.pos}</span> <a class="link bold" onClick={() => setSel(recs.scoutPick.p.id)}>{recs.scoutPick.p.name}</a> <Rt v={recs.scoutPick.v.ovr} /> / <Rt v={recs.scoutPick.v.pot} dim /></div><div class="small dim">The best player left on his grades.</div></div>}
              {recs.coachPick && <div class="deals-rec"><div class="small muted">Head coach <CoachLink id={s.teams[user].hc} /> recommends</div><div><span class="muted">{recs.coachPick.p.pos}</span> <a class="link bold" onClick={() => setSel(recs.coachPick.p.id)}>{recs.coachPick.p.name}</a> <Rt v={recs.coachPick.v.schemeOvr} /> <span class="dim small">in our scheme</span></div><div class="small dim">The best scheme fit at a position of need.</div></div>}
            </div>}
            {shownP ? <>
              <ProspectCard s={s} p={shownP} />
              {mine && <div class="row" style={{ marginTop: '10px' }}><button class="btn primary" id="draft-pick" onClick={() => draftHim(shownP.id)}>Draft {shownP.name}</button><span class="dim small">Round {k.round}, pick {pickNo}. First-year cap cost <Money v={rookieCost(s, k, d.current)} />.</span></div>}
            </> : <div class="muted">Click a name under "Best available" to see his report.</div>}
          </Panel>
          <Panel title="Latest selections" flush>
            <table class="t plain">
              <tbody>
                {recent.map(e => <tr class={e.team === user ? 'sel' : ''}><td class="r dim">{e.round}.{e.pick}</td><td><TeamLink id={e.team} /></td><td class="deals-wrap"><span class="muted">{s.players[e.pid]?.pos ?? s.prospects[e.pid]?.pos}</span> <PlayerLink id={e.pid} /> <span class="dim small">{s.prospects[e.pid]?.school ?? s.players[e.pid]?.college ?? ''}</span><div class="small muted">{commentary(s, e)}</div></td></tr>)}
                {!recent.length && <tr><td class="dim" style={{ padding: '10px' }}>No selections yet. The draft starts with the pick on the clock.</td></tr>}
              </tbody>
            </table>
          </Panel>
        </div>
        <div class="stack">
          <Panel title={`Your remaining picks (${myPicks.length})`} flush>
            <table class="t plain">
              <thead><tr><th>Round</th><th class="r">Pick</th><th>From</th><th class="r" title="First-year cap hit of the slotted rookie contract">Rookie cap cost</th></tr></thead>
              <tbody>
                {myPicks.map((x, i) => <tr class={x.i === d.current ? 'sel' : ''}><td>{ORD[x.p.round]}</td><td class="r">{x.p.pick ?? x.i + 1}</td><td>{x.p.orig === user ? <span class="dim">Own</span> : x.p.orig}</td><td class="r"><Money v={costs[i]} /></td></tr>)}
                {!myPicks.length && <tr><td colSpan={4} class="dim" style={{ padding: '10px' }}>You have no picks left.</td></tr>}
                {myPicks.length > 0 && <tr><td colSpan={3} class="muted">All remaining picks</td><td class="r"><b><Money v={costs.reduce((a, b) => a + b, 0)} /></b></td></tr>}
                <tr><td colSpan={3} class="muted">Cap space now</td><td class="r"><b><Money v={space} sign /></b></td></tr>
              </tbody>
            </table>
          </Panel>
          <NeedsPanel s={s} />
        </div>
      </div>
    </div>
  );
}
function OfferRow({ s, o }: { s: GameState; o: TradeProposal }) {
  return (
    <div class="deals-offer">
      <div class="row tight"><b class="grow"><TeamLink id={o.from} full /></b><button class="btn sm" id={`draft-offer-open-${o.id}`} onClick={() => go('trade', { id: o.id })}>Open in trade screen</button><button class="btn sm" id={`draft-offer-reject-${o.id}`} onClick={() => act(st => T.rejectProposal(st, o.id))}>Reject</button></div>
      {o.note && <div class="small muted">{o.note}</div>}
      <div class="small"><span class="muted">They send: </span>{o.give.map((a, i) => <>{i > 0 && '; '}<AssetLine s={s} a={a} holder={o.from} /></>)}</div>
      <div class="small"><span class="muted">You send: </span>{o.get.map((a, i) => <>{i > 0 && '; '}<AssetLine s={s} a={a} holder={o.to} /></>)}</div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- after the draft
const GRADE_KIND = (g: string) => (g[0] === 'A' ? 'good' : g[0] === 'B' ? 'info' : g[0] === 'C' ? 'warn' : 'bad');
function PostDraft({ s }: { s: GameState }) {
  const d = s.draft!; const user = s.userTeam; const [club, setClub] = useState('ALL'); const [round, setRound] = useState(0); const [q, setQ] = useState('');
  const year = d.season;
  const grades = d.grades ?? {};
  const gradeRows = Object.keys(grades).map(t => ({ t, ...grades[t] }));
  const ORDER = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F'];
  const myClass = d.log.filter(l => l.team === user);
  const udfaOpen = !!d.udfaOpen;
  const udfas = useMemo(() => (udfaOpen ? D.availableUdfas(s).map(id => s.prospects[id]).filter(Boolean).map(p => { const v = view(p); return { p, ovr: v.ovr, sch: v.schemeOvr, pot: v.pot }; }) : []), [store.version, udfaOpen]);
  const rosterCount = teamPlayers(s, user).filter(p => ['A', 'PS', 'IR', 'PUP', 'SUSP'].includes(p.status)).length;
  const closeDate = s.calendar.find(c => c.key === 'udfa')?.date;
  const sign = (id: string) => { const r = act(st => D.signUdfa(st, id)); toast(r.ok ? `Signed ${r.player?.name ?? 'the player'} as an undrafted free agent.` : (r.reason ?? 'He could not be signed.')); };
  const ql = q.trim().toLowerCase();
  const ucols: Col<typeof udfas[number]>[] = [
    { key: 'cr', label: 'Media', align: 'r', sort: r => -(r.p.consensusRank ?? 9999), render: r => r.p.consensusRank ?? <span class="dim">-</span> },
    { key: 'name', label: 'Player', sort: r => r.p.name, render: r => <PlayerLink id={r.p.id} /> },
    { key: 'pos', label: 'Pos', sort: r => -posRank(r.p.pos), render: r => r.p.pos },
    { key: 'school', label: 'School', sort: r => r.p.school, render: r => r.p.school },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => r.ovr, render: r => <Rt v={r.ovr} /> },
    { key: 'sch', label: 'SCH', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'pot', label: 'POT', align: 'r', sort: r => r.pot, render: r => <Rt v={r.pot} dim /> },
    { key: 'sign', label: '', render: r => <button class="btn sm" id={`udfa-sign-${r.p.id}`} onClick={() => sign(r.p.id)}>Sign</button> },
  ];
  const results = d.log.filter(l => (club === 'ALL' || l.team === club) && (!round || l.round === round));
  const name = (pid: string) => s.players[pid]?.name ?? s.prospects[pid]?.name ?? pid;
  return (
    <div class="stack">
      <div class="grid cols-2">
        <Panel title={`Your ${year} draft class${grades[user] ? '' : ''}`} flush right={grades[user] ? <span>Media grade <Pill kind={GRADE_KIND(grades[user].grade)}>{grades[user].grade}</Pill></span> : undefined}>
          {grades[user] && <div class="muted" style={{ padding: '4px 10px 8px' }}>{grades[user].text}</div>}
          <table class="t">
            <thead><tr><th>Round</th><th class="r">Pick</th><th>Pos</th><th>Player</th><th>School</th><th class="r">OVR</th><th class="r">SCH</th><th class="r">POT</th><th class="r">Cap hit {year}</th></tr></thead>
            <tbody>
              {myClass.map(l => { const p = s.players[l.pid]; if (!p) return <tr><td>{ORD[l.round]}</td><td class="r">{l.pick}</td><td colSpan={7}>{name(l.pid)}</td></tr>; const v = view(p); return <tr><td>{ORD[l.round]}</td><td class="r">{l.pick}</td><td>{p.pos}</td><td><PlayerLink id={p.id} /></td><td>{p.college ?? '-'}</td><td class="r"><Rt v={v.ovr} /></td><td class="r"><Rt v={v.schemeOvr} /></td><td class="r"><Rt v={v.pot} dim /></td><td class="r"><Money v={playerCapHit(p, year)} /></td></tr>; })}
              {!myClass.length && <tr><td colSpan={9} class="dim" style={{ padding: '10px' }}>You made no selections in this draft.</td></tr>}
            </tbody>
          </table>
        </Panel>
        <Panel title="Media draft grades" flush>
          <Table rows={gradeRows} maxHeight={330} rowKey={r => r.t} initialSort="grade" selected={r => r.t === user} empty="Grades are published when the draft ends." cols={[
            { key: 'team', label: 'Club', sort: r => s.teams[r.t].name, render: r => <TeamLink id={r.t} full /> },
            { key: 'grade', label: 'Grade', align: 'c', sort: r => -ORDER.indexOf(r.grade), render: r => <b class={GRADE_KIND(r.grade)}>{r.grade}</b> },
            { key: 'text', label: 'Comment', render: r => <span class="deals-wrap">{r.text}</span> },
          ]} />
        </Panel>
      </div>
      {udfaOpen && <Panel title={`Undrafted free agents (${udfas.length} available)`} flush right={<span class="muted small">Your roster: {rosterCount} of 90. Three-year minimum contracts.{closeDate ? ` The market closes on ${fmtDate(addDays(closeDate, 3), false)}.` : ''} <input id="udfa-q" type="search" placeholder="Name or position" value={q} style={{ width: '140px' }} onInput={e => setQ((e.target as HTMLInputElement).value)} /></span>}>
        <Table key={ql} rows={ql ? udfas.filter(r => r.p.name.toLowerCase().includes(ql) || r.p.pos.toLowerCase() === ql) : udfas} cols={ucols} max={60} maxHeight={420} rowKey={r => r.p.id} empty="Nobody is left." />
      </Panel>}
      {!udfaOpen && s.flags[`udfaClosed_${s.season}`] && <Panel><div class="muted">Undrafted free agency has closed. Unsigned college players are now ordinary free agents or out of football.</div></Panel>}
      <Panel title={`${year} draft results (${results.length} picks)`} flush right={<div class="row tight">
        <Select id="res-club" title="Club" value={club} onChange={setClub} options={[{ value: 'ALL', label: 'All clubs' }, { value: user, label: `My club (${user})` }, ...Object.values(s.teams).filter(t => t.id !== user).sort((a, b) => a.name.localeCompare(b.name)).map(t => ({ value: t.id, label: t.name }))]} />
        <Select id="res-round" title="Round" value={round} onChange={setRound} options={[{ value: 0, label: 'All rounds' }, ...[1, 2, 3, 4, 5, 6, 7].map(r => ({ value: r, label: `Round ${r}` }))]} /></div>}>
        <div class="scroll-x" style={{ maxHeight: '560px', overflowY: 'auto' }}>
          <table class="t">
            <thead><tr><th class="r">Pick</th><th>Club</th><th>Pos</th><th>Player</th><th>School</th><th>Note</th></tr></thead>
            <tbody>
              {results.map((l, i) => { const p: Player | Prospect | undefined = s.players[l.pid] ?? s.prospects[l.pid]; const school = s.players[l.pid]?.college ?? s.prospects[l.pid]?.school ?? '-'; return [
                (i === 0 || results[i - 1].round !== l.round) && <tr class="group"><td colSpan={6}>Round {l.round}</td></tr>,
                <tr class={l.team === user ? 'sel' : ''}><td class="r">{l.pick}</td><td><TeamLink id={l.team} full /></td><td>{p?.pos ?? '-'}</td><td><PlayerLink id={l.pid} name={name(l.pid)} /></td><td>{school}</td><td class="muted small">{l.note === 'auto' ? 'Selected by the staff' : l.note ?? ''}</td></tr>,
              ]; })}
              {!results.length && <tr><td colSpan={6} class="dim" style={{ padding: '10px' }}>No picks match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export function DraftScreen() {
  const s = useGame(); const d = s.draft;
  const closedFlag = `draftClosed_${s.season}`;
  useEffect(() => { if (d?.done && !s.flags[closedFlag]) act(st => finishDraft(st)); }, [d?.done]);
  if (!d) return <PreDraft s={s} />;
  if (!d.done) return <LiveDraft s={s} />;
  return <PostDraft s={s} />;
}
