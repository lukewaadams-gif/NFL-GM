// Shop a Player (or a pick): ask the league what it would give for one or two assets.
import { useMemo, useState } from 'preact/hooks';
import type { GameState, TradeAsset, Player, DraftPick, Pos } from '../../../engine/types';
import { ALL_POS } from '../../../engine/types';
import * as T from '../../../engine/trade';
import { nextDraftSeason, teamPlayers, describeAsset } from '../../../engine/value';
import { tradeImpact, playerCapHit } from '../../../engine/cap';
import { leagueYear, fmtMoney, fmtDate } from '../../../engine/util';
import { eventDate } from '../../../engine/calendar';
import { useGame, act, toast, go, store } from '../../store';
import { Panel, Table, Rt, Money, PlayerLink, TeamLink, Select, Stepper, view, posRank, type Col } from '../../kit';
import { ORD, assetKey, sameAsset, pickAsset, teamPicks, dragProps, DropBox, AssetLine, contractSummary, keyStat, parsePickParam, cap1 } from './common';

type Tier = 'rookie' | 'starter' | 'veteran';
const TIERS: { key: Tier; label: string; hint: string }[] = [
  { key: 'rookie', label: 'Players on rookie deals', hint: 'three years of experience or fewer' },
  { key: 'starter', label: 'Starters', hint: 'established starters' },
  { key: 'veteran', label: 'Veterans', hint: 'five or more years of experience' },
];
interface Results { date: string; label: string; offers: T.ShopOffer[] }
let lastResults: Results | null = null;   // kept while the user looks at an offer in the trade screen
let lastAssets: TradeAsset[] = [];

type Row = { p: Player; ovr: number; sch: number; pot: number; hit: number };

export function ShopScreen(props: { pid?: string; pick?: string }) {
  const s = useGame(); const user = s.userTeam;
  const [assets, setAssetsRaw] = useState<TradeAsset[]>(() => {
    const p = props.pid ? s.players[String(props.pid)] : undefined; const k = parsePickParam(props.pick);
    if (p && p.team === user) return [{ t: 'player', pid: p.id }];
    if (k && s.picks.some(x => x.owner === user && !x.used && x.season === k.season && x.round === k.round && x.orig === k.orig)) return [k];
    return lastAssets.filter(a => (a.t === 'player' ? s.players[a.pid]?.team === user : s.picks.some(x => x.owner === user && !x.used && x.season === a.season && x.round === a.round && x.orig === a.orig)));
  });
  const setAssets = (a: TradeAsset[]) => { setAssetsRaw(a); lastAssets = a; };
  const [want, setWant] = useState<'player' | 'picks' | 'either'>('either');
  const [pos, setPos] = useState<Pos | 'ANY'>('ANY');
  const [tiers, setTiers] = useState<Record<Tier, boolean>>({ rookie: false, starter: false, veteran: false });
  const [results, setResults] = useState<Results | null>(lastResults && lastResults.date === s.date ? lastResults : null);
  const open = T.tradeWindowOpen(s);
  const left = Math.max(0, 5 - (s.shopsToday || 0));
  const next = nextDraftSeason(s);

  const rows: Row[] = useMemo(() => { const y = leagueYear(s.date); return teamPlayers(s, user).filter(p => p.status === 'A' || p.status === 'IR').map(p => { const v = view(p); return { p, ovr: v.ovr, sch: v.schemeOvr, pot: v.pot, hit: p.contract ? playerCapHit(p, y) : 0 }; }); }, [store.version]);
  const picks = useMemo(() => teamPicks(s, user), [store.version]);
  const chosen = new Set(assets.map(assetKey));
  const add = (a: TradeAsset) => {
    const own = a.t === 'player' ? s.players[a.pid]?.team === user : picks.some(k => sameAsset(pickAsset(k), a));
    if (!own) { toast('You can only shop your own players and picks.'); return; }
    if (chosen.has(assetKey(a))) return;
    if (assets.length >= 2) { toast('You can shop at most two assets at once. Remove one first.'); return; }
    setAssets([...assets, a.t === 'player' ? { t: 'player', pid: a.pid } : pickAsset(a)]);
  };
  const addBtn = (a: TradeAsset) => (chosen.has(assetKey(a)) ? <span class="dim small">Chosen</span> : <button class="btn sm" aria-label="Add to the assets you are shopping" title="Shop this" onClick={e => { e.stopPropagation(); add(a); }}>+</button>);

  const shop = () => {
    const sel = TIERS.filter(t => tiers[t.key]).map(t => t.key);
    const runs: (Tier | undefined)[] = want === 'picks' || sel.length === 0 || sel.length === 3 ? [undefined] : sel;
    const res = act(st => {
      const before = st.shopsToday || 0; const all: T.ShopOffer[] = []; let fail: string | undefined;
      for (const tier of runs) {
        st.shopsToday = before;   // several tier filters are still one round of calls
        const r = T.shopAsset(st, user, assets.map(a => ({ ...a })), want, { positions: pos === 'ANY' ? undefined : [pos], tier });
        if (!r.ok) { fail = r.reason; break; }
        all.push(...r.offers);
      }
      return { fail, all };
    });
    if (res.fail) { toast(res.fail); return; }
    // one entry per distinct offer; a club that made no offer keeps a single "no" line
    const seen = new Set<string>(); const offers: T.ShopOffer[] = [];
    const withOffer = new Set(res.all.filter(o => o.offer).map(o => o.team));
    for (const o of res.all) {
      const key = o.offer ? o.team + ':' + o.offer.give.map(assetKey).sort().join(',') : o.team + ':none';
      if (seen.has(key) || (!o.offer && withOffer.has(o.team))) continue; seen.add(key); offers.push(o);
    }
    const r: Results = { date: s.date, label: assets.map(a => describeAsset(s, a, user)).join(' and '), offers };
    lastResults = r; setResults(r);
  };
  const openOffer = (o: T.ShopOffer) => {
    if (!o.offer) return; const pr = o.offer;
    act(st => { if (!st.trades.some(t => t.id === pr.id)) st.trades.push({ ...pr, status: 'draft' }); });
    go('trade', { id: pr.id });
  };

  const cols: Col<Row>[] = [
    { key: 'add', label: '', render: r => addBtn({ t: 'player', pid: r.p.id }), width: '34px' },
    { key: 'pos', label: 'Pos', sort: r => -posRank(r.p.pos), render: r => r.p.pos },
    { key: 'name', label: 'Player', sort: r => r.p.last, render: r => <><PlayerLink id={r.p.id} />{r.p.status === 'IR' && <span class="bad small"> IR</span>}{r.p.contract?.ntc && <span class="warn small"> NTC</span>}{r.p.shopped && <span class="info small"> Shopped</span>}</> },
    { key: 'age', label: 'Age', align: 'r', sort: r => r.p.age, render: r => Math.floor(r.p.age) },
    { key: 'ovr', label: 'OVR', align: 'r', sort: r => r.ovr, render: r => <Rt v={r.ovr} /> },
    { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: r => r.sch, render: r => <Rt v={r.sch} /> },
    { key: 'pot', label: 'POT', align: 'r', sort: r => r.pot, render: r => <Rt v={r.pot} dim /> },
    { key: 'hit', label: 'Cap hit', align: 'r', sort: r => r.hit, render: r => <Money v={r.hit} /> },
  ];
  const pcols: Col<DraftPick>[] = [
    { key: 'add', label: '', render: k => addBtn(pickAsset(k)), width: '34px' },
    { key: 'season', label: 'Draft', render: k => k.season },
    { key: 'round', label: 'Round', render: k => `${ORD[k.round]} round${k.comp ? ' (compensatory)' : ''}` },
    { key: 'orig', label: 'Original club', render: k => <TeamLink id={k.orig} full /> },
    { key: 'pick', label: 'Pick', align: 'r', render: k => (k.season === next && k.pick != null ? `No. ${k.pick}` : <span class="dim">Not set</span>) },
  ];
  const yes = results?.offers.filter(o => o.offer) ?? []; const no = results?.offers.filter(o => !o.offer) ?? [];
  const byTeam = new Map<string, T.ShopOffer[]>(); for (const o of yes) byTeam.set(o.team, [...(byTeam.get(o.team) ?? []), o]);

  return (
    <div class="stack">
      {!open && <Panel><div class="warn bold">Trades are closed. The trade deadline passed on {fmtDate(T.tradeDeadline(s))}; you can shop players again when the new league year opens on {fmtDate(eventDate(s, 'leagueYear'))}.</div></Panel>}
      <div class="grid cols-2">
        <div class="stack">
          <Panel title="What you are shopping">
            <DropBox id="shop-drop" onAsset={add}>
              {!assets.length && <div class="dim">Choose one or two players or draft picks: drag them here or press + in the lists.</div>}
              {assets.map(a => {
                const maxPaid = a.t === 'player' ? tradeImpact(s, a.pid, { paidDown: 999 }).paidDown : 0;
                return (
                  <div class="deals-asset" key={assetKey(a)}>
                    <div class="row tight"><span class="grow"><AssetLine s={s} a={a} holder={user} /></span><button class="btn sm" onClick={() => setAssets(assets.filter(x => !sameAsset(x, a)))}>Remove</button></div>
                    {a.t === 'player' && <div class="small muted">{contractSummary(s, s.players[a.pid])}</div>}
                    {a.t === 'player' && maxPaid > 0.004 && <div class="row tight small"><label class="muted" for={`shop-paid-${a.pid}`}>Salary you would pay down (up to {fmtMoney(maxPaid)}):</label>
                      <Stepper id={`shop-paid-${a.pid}`} value={a.paidDown ?? 0} max={maxPaid} onChange={v => setAssets(assets.map(x => (sameAsset(x, a) ? { ...a, paidDown: v > 0 ? v : undefined } : x)))} /></div>}
                  </div>
                );
              })}
            </DropBox>
            <div class="deals-form">
              <label for="shop-want">Ask for</label>
              <Select id="shop-want" value={want} onChange={setWant} options={[{ value: 'either', label: 'Players or picks, whichever is better' }, { value: 'player', label: 'A player' }, { value: 'picks', label: 'Draft picks' }]} />
              <label for="shop-pos">Position wanted</label>
              <Select id="shop-pos" value={pos} onChange={setPos} options={[{ value: 'ANY' as const, label: 'Any position' }, ...ALL_POS.map(p => ({ value: p, label: p }))]} />
              <span>Kind of player</span>
              <div class="row">{TIERS.map(t => <label for={`shop-tier-${t.key}`} title={t.hint}><input id={`shop-tier-${t.key}`} type="checkbox" checked={tiers[t.key]} disabled={want === 'picks'} onChange={e => setTiers({ ...tiers, [t.key]: (e.target as HTMLInputElement).checked })} /> {t.label}</label>)}</div>
            </div>
            <div class="row" style={{ marginTop: '10px' }}>
              <button class="btn primary" id="shop-now" disabled={!assets.length || !open || left <= 0} onClick={shop}>Shop now</button>
              <span class={left ? 'muted' : 'warn'}>{left > 0 ? `You have ${left} more ${left === 1 ? 'shop' : 'shops'} today.` : 'Your staff has made all five rounds of calls for today. Try again tomorrow.'}</span>
            </div>
            <div class="dim small" style={{ marginTop: '4px' }}>Leave the kind-of-player boxes empty to hear about any player. The position and kind filters only apply to players coming back.</div>
          </Panel>
          <Panel title={results ? <>Offers for {results.label}</> : 'Offers'}>
            {!results && <div class="muted">Offers from the other clubs appear here after you shop.</div>}
            {results && !yes.length && <div class="muted">No club made an offer. Try asking for something else, or shop a different asset.</div>}
            {[...byTeam.entries()].map(([team, list]) => (
              <div class="deals-offer" key={team}>
                <div class="deals-boxhead"><TeamLink id={team} full /></div>
                {list.map((o, i) => (
                  <div class="deals-offerrow">
                    <div class="grow stack" style={{ gap: '4px' }}>
                      {o.offer!.give.map(a => {
                        if (a.t === 'pick') return <div>{cap1(describeAsset(s, a, team))}</div>;
                        const p = s.players[a.pid]; const v = view(p);
                        return <div><div><span class="muted">{p.pos}</span> <PlayerLink id={p.id} />, age {Math.floor(p.age)} · OVR <Rt v={v.ovr} /> · SCH <Rt v={v.schemeOvr} /> · POT <Rt v={v.pot} dim /></div><div class="small muted">{contractSummary(s, p)} · {keyStat(s, p)}</div></div>;
                      })}
                    </div>
                    <button class="btn" id={`shop-trade-${team}-${i}`} onClick={() => openOffer(o)}>Trade</button>
                  </div>
                ))}
              </div>
            ))}
            {no.length > 0 && <div class="small dim" style={{ marginTop: '8px' }}>No offer from: {no.map(o => o.team).join(', ')}.</div>}
          </Panel>
        </div>
        <Panel title="Your players and picks" flush>
          <Table rows={rows} cols={cols} initialSort="ovr" rowKey={r => r.p.id} maxHeight={520} rowProps={r => dragProps({ t: 'player', pid: r.p.id })} />
          <div class="deals-subhead">Draft picks</div>
          <Table rows={picks} cols={pcols} plain maxHeight={260} rowKey={k => assetKey(pickAsset(k)) + (k.comp ? 'c' : '')} rowProps={k => dragProps(pickAsset(k))} empty="You own no picks in the next four drafts." />
        </Panel>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- pending and log
function ProposalCard({ s, pr, children }: { s: GameState; pr: import('../../../engine/types').TradeProposal; children: any }) {
  const user = s.userTeam; const other = pr.from === user ? pr.to : pr.from; const mine = pr.from === user ? pr.give : pr.get; const theirs = pr.from === user ? pr.get : pr.give;
  return (
    <div class="deals-offer">
      <div class="row"><b class="grow"><TeamLink id={other} full /></b><span class="dim small">{fmtDate(pr.date, false)}{pr.respondBy ? ` · answer due ${fmtDate(pr.respondBy, false)}` : ''}</span></div>
      {pr.note && <div class="small muted">{pr.note}</div>}
      <div class="grid cols-2" style={{ gap: '8px', marginTop: '4px' }}>
        <div><div class="small muted">You send</div>{mine.length ? mine.map(a => <div><AssetLine s={s} a={a} holder={user} /></div>) : <div class="dim">Nothing</div>}</div>
        <div><div class="small muted">You get</div>{theirs.length ? theirs.map(a => <div><AssetLine s={s} a={a} holder={other} /></div>) : <div class="dim">Nothing</div>}</div>
      </div>
      <div class="row" style={{ marginTop: '6px' }}>{children}</div>
    </div>
  );
}
const STATUS_TEXT: Record<string, string> = { accepted: 'Accepted', rejected: 'Rejected', countered: 'Answered with a counter-offer', expired: 'Expired or withdrawn' };

export function TradePendingScreen() {
  const s = useGame(); const user = s.userTeam; const open = T.tradeWindowOpen(s);
  const got = s.trades.filter(t => t.status === 'pending' && t.to === user);
  const sent = s.trades.filter(t => t.status === 'pending' && t.from === user);
  const recent = s.trades.filter(t => (t.from === user || t.to === user) && t.status !== 'pending' && t.status !== 'draft').slice(-12).reverse();
  const accept = (id: string) => { const r = act(st => T.acceptProposal(st, id)); toast(r.ok ? 'Trade completed.' : (r.reasons[0] ?? r.text)); };
  return (
    <div class="stack">
      {!open && <Panel><div class="warn bold">Trades are closed until the new league year opens on {fmtDate(eventDate(s, 'leagueYear'))}.</div></Panel>}
      <div class="grid cols-2">
        <Panel title={`Offers received (${got.length})`}>
          {!got.length && <div class="muted">No club has an offer on your desk.</div>}
          {got.map(pr => <ProposalCard s={s} pr={pr} key={pr.id}>
            <button class="btn primary" id={`pend-accept-${pr.id}`} disabled={!open} onClick={() => accept(pr.id)}>Accept</button>
            <button class="btn danger" id={`pend-reject-${pr.id}`} onClick={() => { act(st => T.rejectProposal(st, pr.id)); toast('Offer rejected.'); }}>Reject</button>
            <button class="btn" id={`pend-open-${pr.id}`} onClick={() => go('trade', { id: pr.id })}>Open in trade screen</button>
          </ProposalCard>)}
        </Panel>
        <Panel title={`Offers you sent (${sent.length})`}>
          {!sent.length && <div class="muted">You have no offers waiting for an answer. Offers you submit are answered the next morning.</div>}
          {sent.map(pr => <ProposalCard s={s} pr={pr} key={pr.id}>
            <span class="muted grow">Awaiting reply from the {s.teams[pr.to].nick}.</span>
            <button class="btn" id={`pend-open-${pr.id}`} onClick={() => go('trade', { id: pr.id })}>Open in trade screen</button>
            <button class="btn danger" id={`pend-withdraw-${pr.id}`} onClick={() => { act(st => { const o = st.trades.find(t => t.id === pr.id); if (o && o.status === 'pending') o.status = 'expired'; }); toast('Offer withdrawn.'); }}>Withdraw</button>
          </ProposalCard>)}
        </Panel>
      </div>
      <Panel title="Recently answered">
        {!recent.length && <div class="muted">Nothing yet.</div>}
        {recent.map(pr => <ProposalCard s={s} pr={pr} key={pr.id}><span class={pr.status === 'accepted' ? 'good' : 'muted'}>{STATUS_TEXT[pr.status] ?? pr.status}{pr.from === user ? ' (your offer)' : ' (their offer)'}</span></ProposalCard>)}
      </Panel>
    </div>
  );
}

export function TradeLogScreen() {
  const s = useGame();
  const [team, setTeam] = useState('ALL'); const [q, setQ] = useState(''); const [kind, setKind] = useState<'all' | 'players' | 'picks'>('all'); const [month, setMonth] = useState('ALL');
  const rows = useMemo(() => s.tradeLog.map((t, i) => ({ ...t, i })).reverse(), [s.tradeLog.length]);
  const months = useMemo(() => [...new Set(rows.map(r => r.date.slice(0, 7)))], [rows]);
  const hasPlayer = (text: string) => /\b(QB|RB|FB|WR|TE|OT|OG|C|EDGE|DT|LB|CB|S|K|P|LS) [A-Z]/.test(text);
  const list = rows.filter(r => (team === 'ALL' || r.teams.includes(team)) && (month === 'ALL' || r.date.startsWith(month)) && (!q || r.text.toLowerCase().includes(q.toLowerCase()))
    && (kind === 'all' || (kind === 'players' ? hasPlayer(r.text) : !hasPlayer(r.text))));
  const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const cols: Col<typeof rows[number]>[] = [
    { key: 'date', label: 'Date', sort: r => r.date, render: r => fmtDate(r.date, false) },
    { key: 'teams', label: 'Clubs', sort: r => r.teams.join(), render: r => <>{r.teams.map((t, i) => <>{i > 0 && ' / '}<TeamLink id={t} /></>)}</> },
    { key: 'text', label: 'Trade', render: r => <span class="deals-wrap">{r.text}</span> },
  ];
  return (
    <Panel title={`League trade log (${list.length} of ${rows.length})`} flush right={
      <div class="row tight">
        <Select id="tlog-team" title="Club" value={team} onChange={setTeam} options={[{ value: 'ALL', label: 'All clubs' }, { value: s.userTeam, label: `My club (${s.userTeam})` }, ...Object.values(s.teams).filter(t => t.id !== s.userTeam).sort((a, b) => a.name.localeCompare(b.name)).map(t => ({ value: t.id, label: t.name }))]} />
        <Select id="tlog-kind" title="Kind of trade" value={kind} onChange={setKind} options={[{ value: 'all', label: 'All trades' }, { value: 'players', label: 'Involving players' }, { value: 'picks', label: 'Picks only' }]} />
        <Select id="tlog-month" title="Month" value={month} onChange={setMonth} options={[{ value: 'ALL', label: 'Any month' }, ...months.map(m => ({ value: m, label: `${MON[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` }))]} />
        <input id="tlog-q" type="search" placeholder="Player or text" value={q} style={{ width: '150px' }} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      </div>}>
      <Table rows={list} cols={cols} initialSort="date" max={150} rowKey={r => String(r.i)} empty="No trades match these filters." />
    </Panel>
  );
}
