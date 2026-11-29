// Initiate Trade: build a two-club deal, hear the other general manager's reaction in words, and complete or submit it.
import { useMemo, useState } from 'preact/hooks';
import type { GameState, TradeAsset, TradeProposal, Player, DraftPick, PickCondition } from '../../../engine/types';
import * as T from '../../../engine/trade';
import { nextId } from '../../../engine/rng';
import { describeAsset, findPick, nextDraftSeason, teamPlayers } from '../../../engine/value';
import { teamCapSummary, tradeImpact, playerCapHit, lastContractYear } from '../../../engine/cap';
import { ACC_LABEL } from '../../../engine/scouting';
import { leagueYear, fmtDate, fmtMoney } from '../../../engine/util';
import { eventDate } from '../../../engine/calendar';
import { useGame, act, toast, go, store } from '../../store';
import { Panel, Table, Rt, Money, Pill, PlayerLink, TeamLink, Select, Stepper, view, posRank, type Col } from '../../kit';
import { ORD, assetKey, sameAsset, pickAsset, teamPicks, dragProps, DropBox, AssetLine, cap1, listText, an, userSides, VERDICT, type PickAsset } from './common';

interface Deal { other: string; mine: TradeAsset[]; theirs: TradeAsset[]; sourceId?: string }
let saved: Deal | null = null;   // the deal being built survives leaving and coming back to the screen

const clean = (s: GameState, d: Deal): Deal => {
  const ok = (team: string) => (a: TradeAsset) => (a.t === 'player' ? s.players[a.pid]?.team === team : !!findPick(s, a.season, a.round, a.orig, team));
  return { ...d, mine: d.mine.filter(ok(s.userTeam)), theirs: d.theirs.filter(ok(d.other)) };
};
const stripSwaps = (xs: TradeAsset[]) => xs.map(a => (a.t === 'pick' && a.swapWith ? { ...a, swapWith: undefined } : a));
function firstOther(s: GameState) { return Object.keys(s.teams).filter(t => t !== s.userTeam).sort((a, b) => s.teams[a].name.localeCompare(s.teams[b].name))[0]; }

function initial(s: GameState, props: { team?: string; pid?: string; id?: string }): { deal: Deal; source: TradeProposal | null } {
  const src = props.id ? s.trades.find(t => t.id === String(props.id)) ?? null : null;
  if (src && (src.from === s.userTeam || src.to === s.userTeam)) {
    const u = userSides(s, src);
    return { deal: { other: u.other, mine: u.mine.map(a => ({ ...a })), theirs: u.theirs.map(a => ({ ...a })), sourceId: src.id }, source: src };
  }
  let d: Deal = saved && s.teams[saved.other] && saved.other !== s.userTeam ? clean(s, { ...saved, sourceId: undefined }) : { other: firstOther(s), mine: [], theirs: [] };
  const team = props.team ? String(props.team) : undefined;
  if (team && s.teams[team] && team !== s.userTeam && team !== d.other) d = { other: team, mine: stripSwaps(d.mine), theirs: [] };
  const p = props.pid ? s.players[String(props.pid)] : undefined;
  if (p?.team) {
    const a: TradeAsset = { t: 'player', pid: p.id };
    if (p.team === s.userTeam) { if (!d.mine.some(x => sameAsset(x, a))) d = { ...d, mine: [...d.mine, a] }; }
    else { if (p.team !== d.other) d = { other: p.team, mine: stripSwaps(d.mine), theirs: [] }; if (!d.theirs.some(x => sameAsset(x, a))) d = { ...d, theirs: [...d.theirs, a] }; }
  }
  return { deal: d, source: null };
}

type RosterRow = { p: Player; ovr: number; sch: number; pot: number; acc: number; hit: number; base: number; last: number };
function rosterRows(s: GameState, team: string): RosterRow[] {
  const y = leagueYear(s.date);
  return teamPlayers(s, team).filter(p => p.status === 'A' || p.status === 'IR').map(p => {
    const v = view(p); const cy = p.contract?.years.find(x => x.y === y);
    return { p, ovr: v.ovr, sch: v.schemeOvr, pot: v.pot, acc: v.acc, hit: p.contract ? playerCapHit(p, y) : 0, base: cy?.base ?? 0, last: p.contract ? lastContractYear(p.contract) : 0 };
  });
}

function conditionText(s: GameState, a: PickAsset, c: Omit<PickCondition, 'text'>, receiver: string): string {
  const yr = a.season - 1; const pl = c.playerId ? s.players[c.playerId] : undefined;
  const ifText = c.kind === 'snaps' ? `${pl?.name ?? 'the player'} plays at least ${c.threshold} snaps in ${yr}`
    : c.kind === 'probowl' ? `${pl?.name ?? 'the player'} is named to the Pro Bowl in ${yr}`
      : `the ${s.teams[pl?.team ?? receiver]?.nick ?? 'club'} make the playoffs in ${yr}`;
  return c.voidIfNot ? `conveyed only if ${ifText}` : `becomes a ${ORD[c.upgradeRound ?? a.round]}-round pick if ${ifText}`;
}

/** Small form on an offered pick: make it conditional or turn it into a swap for one of the other club's picks in the same round. */
function PickTerms({ s, a, giver, taker, oppAssets, onChange, idp }: { s: GameState; a: PickAsset; giver: string; taker: string; oppAssets: TradeAsset[]; onChange: (a: PickAsset) => void; idp: string }) {
  const c = a.condition;
  const players = oppAssets.filter(x => x.t === 'player').map(x => s.players[(x as any).pid]).filter(Boolean) as Player[];
  const setCond = (patch: Partial<PickCondition> | null) => {
    if (!patch) { onChange({ ...a, condition: undefined }); return; }
    const base: Omit<PickCondition, 'text'> = { kind: c?.kind ?? 'snaps', threshold: c?.threshold ?? 500, playerId: c?.playerId ?? players[0]?.id, upgradeRound: c?.upgradeRound, voidIfNot: c?.voidIfNot ?? (a.round === 1), ...patch };
    if (base.kind === 'playoffs' || base.kind === 'probowl') base.threshold = 1;
    if (base.kind === 'snaps' && base.threshold < 50) base.threshold = 500;
    if (!base.voidIfNot && (!base.upgradeRound || base.upgradeRound >= a.round)) base.upgradeRound = a.round - 1;
    if (base.voidIfNot) base.upgradeRound = undefined;
    if (!base.voidIfNot && !findPick(s, a.season, base.upgradeRound!, a.orig, a.orig)) { base.voidIfNot = true; base.upgradeRound = undefined; }
    onChange({ ...a, condition: { ...base, text: conditionText(s, a, base, taker) } });
  };
  const upgrades = [1, 2, 3, 4, 5, 6].filter(r => r < a.round && !!findPick(s, a.season, r, a.orig, a.orig));
  const swaps = teamPicks(s, taker).filter(k => k.round === a.round && k.season === a.season && !oppAssets.some(x => sameAsset(x, pickAsset(k))));
  const swapVal = a.swapWith ? `${a.swapWith.season}-${a.swapWith.round}-${a.swapWith.orig}` : '';
  return (
    <div class="deals-terms stack" style={{ gap: '6px' }}>
      <div class="row tight">
        <label for={`${idp}-cond`}><input id={`${idp}-cond`} type="checkbox" checked={!!c} onChange={e => setCond((e.target as HTMLInputElement).checked ? {} : null)} /> Conditional pick</label>
      </div>
      {c && <div class="row tight">
        <span class="muted">If</span>
        <Select id={`${idp}-kind`} value={c.kind} onChange={v => setCond({ kind: v })} options={[{ value: 'snaps', label: 'a player reaches a snap count' }, { value: 'playoffs', label: 'the club makes the playoffs' }, { value: 'probowl', label: 'a player makes the Pro Bowl' }]} />
        {c.kind !== 'playoffs' && (players.length
          ? <Select id={`${idp}-player`} value={c.playerId ?? players[0].id} onChange={v => setCond({ playerId: v })} options={players.map(p => ({ value: p.id, label: p.name }))} />
          : <span class="warn small">Add a player to the other side of the deal first: the condition is about him.</span>)}
        {c.kind === 'snaps' && <><label for={`${idp}-thr`} class="muted">snaps</label><input id={`${idp}-thr`} type="number" min="50" max="1200" step="50" value={c.threshold} style={{ width: '70px' }} onChange={e => setCond({ threshold: Math.max(50, Number((e.target as HTMLInputElement).value) || 500) })} /></>}
        <span class="muted">then</span>
        <Select id={`${idp}-effect`} value={c.voidIfNot ? 'void' : `up${c.upgradeRound}`} onChange={v => setCond(v === 'void' ? { voidIfNot: true } : { voidIfNot: false, upgradeRound: Number(v.slice(2)) })}
          options={[...upgrades.map(r => ({ value: `up${r}`, label: `the pick becomes a ${ORD[r]}-round pick` })), { value: 'void', label: 'the pick is conveyed (void if not met)' }]} />
      </div>}
      <div class="row tight">
        <label for={`${idp}-swap`} class="muted">Pick swap:</label>
        <select id={`${idp}-swap`} value={swapVal} onChange={e => { const k = swaps.find(x => `${x.season}-${x.round}-${x.orig}` === (e.target as HTMLSelectElement).value); onChange({ ...a, swapWith: k ? { season: k.season, round: k.round, orig: k.orig } : undefined }); }}>
          <option value="">Straight pick, no swap</option>
          {swaps.map(k => <option value={`${k.season}-${k.round}-${k.orig}`}>Swap for the {s.teams[taker].nick} {k.season} {ORD[k.round]}-round pick{k.orig !== taker ? ` (from ${k.orig})` : ''}</option>)}
        </select>
        {!swaps.length && <span class="dim small">The {s.teams[taker].nick} have no free {a.season} {ORD[a.round]}-round pick to swap.</span>}
      </div>
      <span class="dim small">The {s.teams[giver].nick} send this pick{a.swapWith ? ' and get the other pick back' : ''}.</span>
    </div>
  );
}

function OfferBox({ s, team, taker, assets, oppAssets, locked, onDrop, onRemove, onChange, side }: {
  s: GameState; team: string; taker: string; assets: TradeAsset[]; oppAssets: TradeAsset[]; locked: boolean; side: string;
  onDrop: (a: TradeAsset) => void; onRemove: (a: TradeAsset) => void; onChange: (a: TradeAsset) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <DropBox id={`trade-drop-${side}`} onAsset={onDrop}>
      <div class="deals-boxhead">{s.teams[team].name} offered</div>
      {!assets.length && <div class="dim small">Nothing yet. Drag a player or pick here, or press + in the lists below.</div>}
      {assets.map(a => {
        const k = assetKey(a); const maxPaid = a.t === 'player' && !locked ? tradeImpact(s, a.pid, { paidDown: 999 }).paidDown : 0;
        return (
          <div class="deals-asset" key={k}>
            <div class="row tight">
              <span class="grow"><AssetLine s={s} a={a} holder={team} /></span>
              {!locked && a.t === 'pick' && <button class="btn sm" id={`trade-terms-${side}-${k}`} onClick={() => setOpen(open === k ? null : k)}>{open === k ? 'Hide pick terms' : 'Pick terms'}</button>}
              {!locked && <button class="btn sm" onClick={() => onRemove(a)}>Remove</button>}
            </div>
            {a.t === 'player' && s.players[a.pid]?.contract?.ntc && <div class="warn small">No-trade clause: {T.wouldWaiveNoTrade(s, a.pid, taker) ? `he would waive it to join the ${s.teams[taker].nick}` : `he will not waive it to join the ${s.teams[taker].nick}`}.</div>}
            {a.t === 'player' && !locked && maxPaid > 0.004 && (
              <div class="row tight small">
                <label for={`trade-paid-${a.pid}`} class="muted">Salary the {s.teams[team].nick} pay down (up to {fmtMoney(maxPaid)}):</label>
                <Stepper id={`trade-paid-${a.pid}`} value={a.paidDown ?? 0} max={maxPaid} steps={[1, 0.1]} onChange={v => onChange({ ...a, paidDown: v > 0 ? v : undefined })} />
              </div>
            )}
            {a.t === 'pick' && !locked && open === k && <PickTerms s={s} a={a} giver={team} taker={taker} oppAssets={oppAssets} onChange={onChange} idp={`trade-${side}-${k}`} />}
          </div>
        );
      })}
    </DropBox>
  );
}

function RosterPanel({ s, team, rows, picks, inDeal, onAdd, locked, side }: { s: GameState; team: string; rows: RosterRow[]; picks: DraftPick[]; inDeal: Set<string>; onAdd: (a: TradeAsset) => void; locked: boolean; side: string }) {
  const [mode, setMode] = useState<'contract' | 'ratings'>('contract');
  const next = nextDraftSeason(s);
  const add = (a: TradeAsset) => (inDeal.has(assetKey(a)) ? <span class="dim small">In deal</span> : <button class="btn sm" aria-label="Add to the deal" title="Add to the deal" disabled={locked} onClick={e => { e.stopPropagation(); onAdd(a); }}>+</button>);
  const head: Col<RosterRow>[] = [
    { key: 'add', label: '', render: r => add({ t: 'player', pid: r.p.id }), width: '34px' },
    { key: 'pos', label: 'Pos', sort: r => -posRank(r.p.pos), render: r => r.p.pos },
    { key: 'name', label: 'Player', sort: r => r.p.last, render: r => <><PlayerLink id={r.p.id} />{r.p.status === 'IR' && <span class="bad small"> IR</span>}{r.p.contract?.ntc && <span class="warn small" title="No-trade clause"> NTC</span>}{r.p.onBlock && <span class="info small" title="On the trading block"> Block</span>}</> },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => Math.floor(r.p.age) },
    { key: 'ovr', label: 'OVR', title: 'Overall rating as your scout sees it', align: 'r', sort: r => r.ovr, render: r => <Rt v={r.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
  ];
  const tail: Col<RosterRow>[] = mode === 'contract' ? [
    { key: 'hit', label: 'Cap hit', align: 'r', sort: r => r.hit, render: r => <Money v={r.hit} /> },
    { key: 'base', label: 'Base salary', align: 'r', sort: r => r.base, render: r => <Money v={r.base} /> },
    { key: 'last', label: 'Signed through', align: 'r', sort: r => r.last, render: r => r.last || '-' },
    { key: 'deal', label: 'Deal', render: r => (r.p.contract?.rookie ? 'Rookie' : r.p.contract?.tag ? 'Tag' : 'Veteran') },
  ] : [
    { key: 'pot', label: 'POT', title: 'Potential', align: 'r', sort: r => r.pot, render: r => <Rt v={r.pot} dim /> },
    { key: 'exp', label: 'Exp', align: 'r', sort: r => r.p.exp, render: r => r.p.exp },
    { key: 'acc', label: 'Scouting accuracy', sort: r => r.acc, render: r => ACC_LABEL(r.acc) },
    { key: 'mor', label: 'Morale', align: 'r', sort: r => r.p.morale, render: r => Math.round(r.p.morale) },
  ];
  const pcols: Col<DraftPick>[] = [
    { key: 'add', label: '', render: k => add(pickAsset(k)), width: '34px' },
    { key: 'season', label: 'Draft', render: k => k.season },
    { key: 'round', label: 'Round', render: k => `${ORD[k.round]} round${k.comp ? ' (compensatory)' : ''}` },
    { key: 'orig', label: 'Original club', render: k => <TeamLink id={k.orig} full /> },
    { key: 'pick', label: 'Pick', align: 'r', render: k => (k.season === next && k.pick != null ? `No. ${k.pick}` : <span class="dim">Not set</span>) },
    { key: 'cond', label: 'Condition', render: k => (k.condition ? <span class="small">{k.condition.text}</span> : <span class="dim">None</span>) },
  ];
  return (
    <Panel title={<>{s.teams[team].name} roster</>} flush right={<Select id={`trade-view-${side}`} value={mode} onChange={setMode} options={[{ value: 'contract', label: 'Contract info' }, { value: 'ratings', label: 'Ratings' }]} />}>
      <Table rows={rows} cols={[...head, ...tail]} initialSort="ovr" rowKey={r => r.p.id} maxHeight={380} rowProps={r => (locked ? {} : dragProps({ t: 'player', pid: r.p.id }))} empty="No tradeable players." />
      <div class="deals-subhead">Draft picks</div>
      <Table rows={picks} cols={pcols} plain rowKey={k => assetKey(pickAsset(k)) + (k.comp ? 'c' : '')} maxHeight={220} rowProps={k => (locked ? {} : dragProps(pickAsset(k)))} empty="No draft picks in the next four drafts." />
    </Panel>
  );
}

export function TradeScreen(props: { team?: string; pid?: string; id?: string }) {
  const s = useGame(); const user = s.userTeam;
  const [init] = useState(() => initial(s, props));
  const [deal, setDealRaw] = useState<Deal>(init.deal);
  const [editing, setEditing] = useState(false);
  const [miw, setMiw] = useState<T.MakeItWork | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const source = deal.sourceId ? s.trades.find(t => t.id === deal.sourceId) ?? null : null;
  const lockedKind: 'incoming' | 'sent' | null = !editing && source?.status === 'pending' ? (source.to === user ? 'incoming' : 'sent') : null;
  const locked = !!lockedKind;
  const open = T.tradeWindowOpen(s);
  // an untouched copy of the other club's own pending offer: they already said yes to this
  const theirOffer = !!source && source.status === 'pending' && source.to === user && editing
    && JSON.stringify(userSides(s, source).mine) === JSON.stringify(deal.mine) && JSON.stringify(userSides(s, source).theirs) === JSON.stringify(deal.theirs);
  const setDeal = (d: Deal) => { setDealRaw(d); setMiw(null); setNotice(null); saved = { ...d, sourceId: undefined }; };
  const other = deal.other;

  const dealKey = JSON.stringify(deal);
  const pr: TradeProposal = useMemo(() => ({ id: '', date: s.date, from: user, to: other, give: deal.mine, get: deal.theirs, status: 'draft' as const }), [dealKey, s.date]);
  const empty = !deal.mine.length && !deal.theirs.length;
  const calc = useMemo(() => {
    const y = leagueYear(s.date);
    const space = { [user]: teamCapSummary(s, user, y).space, [other]: teamCapSummary(s, other, y).space };
    const delta = (gives: TradeAsset[], gets: TradeAsset[]) => {
      let d = 0;
      for (const a of gets) if (a.t === 'player') d -= tradeImpact(s, a.pid, { paidDown: a.paidDown }).acquiringHitNow;
      for (const a of gives) if (a.t === 'player') d += tradeImpact(s, a.pid, { paidDown: a.paidDown }).savingsNow;
      return d;
    };
    const after = { [user]: space[user] + delta(deal.mine, deal.theirs), [other]: space[other] + delta(deal.theirs, deal.mine) };
    if (empty) return { space, after, blockers: [] as string[], reaction: '', acceptable: false, advice: null as ReturnType<typeof T.tradeAdvice> | null };
    const ev = T.evaluateTrade(s, pr, other);
    return { space, after, blockers: ev.blockers, reaction: ev.reaction, acceptable: ev.acceptable, advice: T.tradeAdvice(s, pr, user) };
  }, [dealKey, store.version]);
  const rosters = useMemo(() => ({ mine: rosterRows(s, user), theirs: rosterRows(s, other), myPicks: teamPicks(s, user), theirPicks: teamPicks(s, other) }), [other, store.version]);
  const inDeal = new Set([...deal.mine, ...deal.theirs].map(assetKey));
  const teamOpts = useMemo(() => Object.values(s.teams).filter(t => t.id !== user).sort((a, b) => a.name.localeCompare(b.name)).map(t => ({ value: t.id, label: t.name })), [user]);

  const ownerOf = (a: TradeAsset): string | null => (a.t === 'player' ? s.players[a.pid]?.team ?? null : findPick(s, a.season, a.round, a.orig, user) ? user : findPick(s, a.season, a.round, a.orig, other) ? other : null);
  const addAsset = (a: TradeAsset) => {
    if (locked) return;
    const o = ownerOf(a);
    if (o !== user && o !== other) { toast(`That asset belongs to neither the ${s.teams[user].nick} nor the ${s.teams[other].nick}. Choose the other club first.`); return; }
    if (inDeal.has(assetKey(a))) return;
    const fresh: TradeAsset = a.t === 'player' ? { t: 'player', pid: a.pid } : pickAsset(a);
    setDeal(o === user ? { ...deal, mine: [...deal.mine, fresh] } : { ...deal, theirs: [...deal.theirs, fresh] });
  };
  const removeAsset = (a: TradeAsset) => {
    const drop = (xs: TradeAsset[]) => xs.filter(x => !sameAsset(x, a)).map(x => (x.t === 'pick' && x.condition?.playerId && a.t === 'player' && x.condition.playerId === a.pid ? { ...x, condition: undefined } : x));
    setDeal({ ...deal, mine: drop(deal.mine), theirs: drop(deal.theirs) });
  };
  const changeAsset = (a: TradeAsset) => {
    const rep = (xs: TradeAsset[]) => xs.map(x => (sameAsset(x, a) ? a : x));
    // a pick named in a swap cannot also be listed on its own
    const sw = a.t === 'pick' && a.swapWith ? pickAsset(a.swapWith) : null;
    const d = { ...deal, mine: rep(deal.mine), theirs: rep(deal.theirs) };
    if (sw) { d.mine = d.mine.filter(x => !sameAsset(x, sw)); d.theirs = d.theirs.filter(x => !sameAsset(x, sw)); }
    setDeal(d);
  };
  const chooseTeam = (t: string) => setDeal({ other: t, mine: stripSwaps(deal.mine).map(a => (a.t === 'pick' ? { ...a, condition: undefined } : a)), theirs: [] });
  const clear = () => { setDeal({ other, mine: [], theirs: [] }); setEditing(true); };
  const retireSource = (status: TradeProposal['status']) => act(st => { const o = st.trades.find(t => t.id === deal.sourceId); if (o && (o.status === 'pending' || o.status === 'draft')) o.status = status; });

  const complete = () => {
    const r = act(st => { const o = st.trades.find(t => t.id === deal.sourceId); const res = T.executeTrade(st, { ...pr, id: nextId(st, 'tr') }); if (res.ok && o && (o.status === 'pending' || o.status === 'draft')) o.status = o.status === 'pending' ? 'countered' : 'accepted'; return res; });
    if (!r.ok) { toast(r.reasons[0] ?? r.text); return; }
    toast('Trade completed.'); saved = null; setDealRaw({ other, mine: [], theirs: [] }); setMiw(null); setEditing(true); setNotice(`Trade completed. ${r.text}`);
  };
  const submit = () => {
    const r = act(st => T.submitProposal(st, { ...pr, id: '', give: pr.give.map(a => ({ ...a })), get: pr.get.map(a => ({ ...a })) }));
    if (!r.ok) { toast(r.reasons[0] ?? 'The offer could not be sent.'); return; }
    if (deal.sourceId) retireSource(source?.status === 'pending' ? 'countered' : 'expired');
    saved = null; setDealRaw({ other, mine: [], theirs: [] }); setMiw(null); setEditing(true);
    setNotice(`Your offer has gone to the ${s.teams[other].name}. They will answer tomorrow morning: look for the reply in your inbox or under Pending.`);
    toast('Offer submitted. The answer comes tomorrow morning.');
  };
  const accept = () => { const r = act(st => T.acceptProposal(st, deal.sourceId!)); if (!r.ok) { toast(r.reasons[0] ?? r.text); return; } saved = null; toast('Trade completed.'); setDealRaw({ other, mine: [], theirs: [] }); setEditing(true); setNotice(`Trade completed. ${r.text}`); };
  const reject = () => { act(st => T.rejectProposal(st, deal.sourceId!)); toast('Offer rejected.'); setDealRaw({ other, mine: [], theirs: [] }); setEditing(true); setNotice(`You turned down the offer from the ${s.teams[other].name}.`); };
  const withdraw = () => { retireSource('expired'); toast('Offer withdrawn.'); setEditing(true); setNotice('You withdrew the offer. It is loaded below if you want to change it.'); };
  const makeWork = () => setMiw(T.makeItWork(s, pr));
  const applyAlt = (alt: T.TradeAlternative) => { const u = userSides(s, alt.proposal); setDeal({ ...deal, mine: u.mine, theirs: u.theirs }); };

  const say = (team: string, xs: TradeAsset[]) => (xs.length ? `The ${s.teams[team].name} send ${listText(xs.map(a => an(describeAsset(s, a, team)) + (a.t === 'player' && a.paidDown ? ` (and pay ${fmtMoney(a.paidDown)} of his salary)` : '')))}.` : `The ${s.teams[team].name} send nothing.`);
  const gm = s.teams[other].gm?.name;
  const deadline = T.tradeDeadline(s);
  const capPanel = (team: string) => (
    <div class="row" style={{ marginBottom: '6px' }}>
      <span class="muted">Cap space</span><b><Money v={calc.space[team]} sign /></b>
      {!empty && <><span class="muted">after this trade</span><b><Money v={calc.after[team]} sign /></b></>}
    </div>
  );

  return (
    <div class="stack">
      {!open && <Panel><div class="warn bold">Trades are closed. The trade deadline passed on {fmtDate(deadline)}; deals can be made again when the new league year opens on {fmtDate(eventDate(s, 'leagueYear'))}. You can still look at rosters and plan a deal.</div></Panel>}
      {notice && <Panel><div class="row"><span class="good grow">{notice}</span>{s.draft && !s.draft.done && <button class="btn sm primary" id="trade-back-draft" onClick={() => go('draft')}>Return to the Draft Room</button>}<button class="btn sm" onClick={() => go('tradepending')}>Open pending offers</button></div></Panel>}
      {!notice && s.draft && !s.draft.done && <Panel><div class="row"><span class="grow muted">The draft is waiting for you.</span><button class="btn sm" id="trade-back-draft" onClick={() => go('draft')}>Return to the Draft Room</button></div></Panel>}
      {lockedKind === 'incoming' && <Panel><div class="row"><span class="grow"><b>Offer from the {s.teams[other].name}</b>{source?.note ? <span class="muted"> — {source.note}</span> : null}{source?.respondBy ? <span class="muted"> Answer by {fmtDate(source.respondBy)}.</span> : null}</span>
        <button class="btn primary" id="trade-accept" disabled={!open} onClick={accept}>Accept</button><button class="btn danger" id="trade-reject" onClick={reject}>Reject</button><button class="btn" id="trade-counter" onClick={() => setEditing(true)}>Edit into a counter-offer</button></div></Panel>}
      {lockedKind === 'sent' && <Panel><div class="row"><span class="grow"><b>Your offer to the {s.teams[other].name} is awaiting their reply.</b> <span class="muted">They answer the morning after you send it.</span></span><button class="btn danger" id="trade-withdraw" onClick={withdraw}>Withdraw</button></div></Panel>}
      {source && !lockedKind && !editing && source.status !== 'draft' && <Panel><div class="muted">This offer is no longer open ({source.status}). It is loaded below as a starting point for a new one.</div></Panel>}

      <div class="grid cols-3 deals-traderow">
        <Panel title={<TeamLink id={user} full />}>
          {capPanel(user)}
          <OfferBox s={s} side="mine" team={user} taker={other} assets={deal.mine} oppAssets={deal.theirs} locked={locked} onDrop={addAsset} onRemove={removeAsset} onChange={changeAsset} />
        </Panel>
        <Panel title="Trade Summary">
          {empty ? <div class="muted">Add players or picks from the lists below to start a deal with the {s.teams[other].name}.</div> : (
            <div class="stack" style={{ gap: '8px' }}>
              <div>{say(user, deal.mine)}<br />{say(other, deal.theirs)}</div>
              {calc.blockers.length > 0 && <div class="bad">{calc.blockers.map(b => <div>Cannot go through: {b}</div>)}</div>}
              {lockedKind !== 'incoming' && <div><div class="small muted">{gm ? `${gm}, ${s.teams[other].nick} general manager` : `${s.teams[other].nick} general manager`}</div><div class="speech">{theirOffer && !calc.blockers.length ? 'This is the offer we made. Say yes and we have a deal.' : calc.reaction}</div></div>}
              {miw && <div>
                <div class="small muted">What it would take</div>
                <div class="speech">{miw.status === 'fair' ? 'This deal is acceptable as it stands. ' : ''}{miw.text}</div>
                {miw.alternatives.map((alt, i) => <div class="row tight" style={{ marginTop: '4px' }}><span class="grow">{alt.by === user ? 'You add' : `The ${s.teams[alt.by].nick} add`}: {listText(alt.add.map(a => describeAsset(s, a, alt.by)))}</span><button class="btn sm" id={`trade-alt-${i}`} onClick={() => applyAlt(alt)}>Add</button></div>)}
              </div>}
              {calc.advice && <div class="stack" style={{ gap: '6px' }}>
                {[['Head scout', calc.advice.scout], ['Head coach', calc.advice.coach]].map(([role, o]: any) => (
                  <div><div class="row tight small"><span class="muted">{role}</span><b>{o.name}</b><Pill kind={VERDICT[o.verdict].kind}>{VERDICT[o.verdict].label}</Pill></div><div>{o.text}</div></div>
                ))}
              </div>}
            </div>
          )}
          {!locked && <div class="row" style={{ marginTop: '10px' }}>
            <button class="btn" id="trade-makework" disabled={empty || !open || theirOffer} onClick={makeWork}>Make this work now</button>
            {theirOffer ? <button class="btn primary" id="trade-accept" disabled={!open} onClick={accept}>Accept their offer</button>
              : calc.acceptable && <button class="btn primary" id="trade-complete" disabled={!open} onClick={complete}>Complete trade</button>}
            <button class="btn" id="trade-submit" disabled={empty || !open || calc.blockers.length > 0 || theirOffer} title={theirOffer ? 'Change the deal first: this is still their offer' : undefined} onClick={submit}>Submit offer</button>
            <button class="btn" id="trade-clear" disabled={empty} onClick={clear}>Clear</button>
          </div>}
          {!locked && !empty && <div class="dim small" style={{ marginTop: '6px' }}>"Make this work now" asks the other general manager what he needs today. "Submit offer" leaves it with him: the answer comes tomorrow morning.</div>}
        </Panel>
        <Panel title={<TeamLink id={other} full />} right={<Select id="trade-team" title="Trade partner" value={other} onChange={t => { if (!locked) chooseTeam(t); else toast('Press "Edit into a counter-offer" before changing clubs.'); }} options={teamOpts} />}>
          {capPanel(other)}
          <OfferBox s={s} side="theirs" team={other} taker={user} assets={deal.theirs} oppAssets={deal.mine} locked={locked} onDrop={addAsset} onRemove={removeAsset} onChange={changeAsset} />
        </Panel>
      </div>
      <div class="grid cols-2">
        <RosterPanel s={s} side="mine" team={user} rows={rosters.mine} picks={rosters.myPicks} inDeal={inDeal} onAdd={addAsset} locked={locked} />
        <RosterPanel s={s} side="theirs" team={other} rows={rosters.theirs} picks={rosters.theirPicks} inDeal={inDeal} onAdd={addAsset} locked={locked} />
      </div>
    </div>
  );
}
/** Used by other screens in this group to hand a stored proposal to the trade screen. */
export const openProposal = (id: string) => go('trade', { id });
export { cap1 };
