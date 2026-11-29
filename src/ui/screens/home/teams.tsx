// The table of all 32 clubs, and one club's page.
import { useMemo } from 'preact/hooks';
import { useGame, go } from '../../store';
import { Panel, Table, KV, Rt, Bar, Money, Pill, PlayerLink, TeamLink, CoachLink, view, posRank, type Col } from '../../kit';
import { fmtDate } from '../../../engine/util';
import { conferenceSeeds, recordStr } from '../../../engine/standings';
import { teamUnitRatings, type UnitRatings } from '../../../engine/depth';
import { teamCapSummary, capYear, lastContractYear } from '../../../engine/cap';
import { SCHEME } from '../../../engine/schemes';
import { coachOverall } from '../../../engine/people';
import { teamChemistry } from '../../../engine/morale';
import type { Game, Player, Team } from '../../../engine/types';
import { gameLabel, hexOk, MARKET_LABEL, ownerTraits, pct3, seasonGames, shortDate, Stat, STRATEGY_LABEL, streakStr, fmtTime, ver } from './util';
import { txKindLabel } from './news';

interface TRow { t: Team; u: UnitRatings; space: number; pct: number }
export function Teams() {
  const s = useGame();
  const rows = useMemo<TRow[]>(() => Object.values(s.teams).map(t => { const r = t.record; const gp = r.w + r.l + r.t; return { t, u: teamUnitRatings(s, t.id), space: teamCapSummary(s, t.id).space, pct: gp ? (r.w + r.t / 2) / gp : 0 }; }), [ver()]);
  const scheme = (id: string) => SCHEME[id]?.name ?? id;
  const cols: Col<TRow>[] = [
    { key: 'team', label: 'Club', sort: r => r.t.name, render: r => <TeamLink id={r.t.id} full /> },
    { key: 'div', label: 'Division', sort: r => `${r.t.conf} ${r.t.div}`, render: r => <span class="muted">{r.t.conf} {r.t.div}</span> },
    { key: 'rec', label: 'Record', align: 'r', sort: r => r.pct, render: r => recordStr(r.t.record) },
    { key: 'pct', label: 'Pct', align: 'r', sort: r => r.pct, render: r => pct3(r.pct) },
    { key: 'off', label: 'OFF', title: 'Offense rating of the current lineup', align: 'r', sort: r => r.u.offense, render: r => <Rt v={r.u.offense} /> },
    { key: 'def', label: 'DEF', title: 'Defense rating of the current lineup', align: 'r', sort: r => r.u.defense, render: r => <Rt v={r.u.defense} /> },
    { key: 'ovr', label: 'OVR', title: 'Overall rating of the current lineup', align: 'r', sort: r => r.u.overall, render: r => <Rt v={r.u.overall} /> },
    { key: 'hc', label: 'Head coach', sort: r => s.coaches[r.t.hc ?? '']?.name ?? '', render: r => <CoachLink id={r.t.hc} /> },
    { key: 'os', label: 'Offensive scheme', sort: r => scheme(r.t.offScheme), render: r => scheme(r.t.offScheme) },
    { key: 'ds', label: 'Defensive scheme', sort: r => scheme(r.t.defScheme), render: r => scheme(r.t.defScheme) },
    { key: 'cap', label: 'Cap space', align: 'r', sort: r => r.space, render: r => <Money v={r.space} sign /> },
    { key: 'strat', label: 'Strategy', sort: r => r.t.strategy ?? 'neutral', render: r => { const k = r.t.strategy ?? 'neutral'; return <Pill kind={k === 'contend' ? 'good' : k === 'rebuild' ? 'warn' : undefined}>{STRATEGY_LABEL[k]}</Pill>; } },
  ];
  return <Panel title="All 32 Clubs" flush right={<span class="muted small">Click a column heading to sort</span>}><Table rows={rows} cols={cols} initialSort="ovr" selected={r => r.t.id === s.userTeam} rowKey={r => r.t.id} /></Panel>;
}

// ---------------------------------------------------------------- one club
const STATUS: Record<string, [string, 'good' | 'bad' | 'warn' | 'info' | undefined]> = { PS: ['Practice squad', undefined], IR: ['Injured reserve', 'bad'], PUP: ['PUP', 'warn'], SUSP: ['Suspended', 'bad'] };
const traitBar = (label: string, v: number, lo: string, hi: string): [any, any] => [label, <div class="row tight"><span class="num" style={{ width: '24px' }}>{v}</span><div class="grow"><Bar v={v} max={100} color="var(--info)" /></div><span class="dim small" style={{ width: '120px' }}>{v >= 60 ? hi : v <= 40 ? lo : 'Average'}</span></div>];

export function TeamPage({ id }: { id?: string }) {
  const s = useGame(); const t = s.teams[String(id ?? s.userTeam)];
  const tid = t?.id ?? '';
  const data = useMemo(() => {
    if (!t) return null;
    const year = capYear(s);
    const roster = Object.values(s.players).filter(p => p.team === tid && p.status !== 'RET' && p.status !== 'FA').map(p => ({ p, v: view(p), left: p.contract ? lastContractYear(p.contract) - year + 1 : 0 }))
      .sort((a, b) => posRank(a.p.pos) - posRank(b.p.pos) || b.v.ovr - a.v.ovr);
    const seeds = conferenceSeeds(s, t.conf); const seed = seeds.findIndex(r => r.id === tid) + 1;
    return { roster, units: teamUnitRatings(s, tid), cap: teamCapSummary(s, tid), seed, chem: teamChemistry(s, tid) };
  }, [tid, ver()]);
  if (!t || !data) return <Panel title="Club not found"><span class="dim">There is no club with this code. Open the list of clubs and pick one.</span> <button class="btn sm" onClick={() => go('teams')}>Open Teams</button></Panel>;
  const { roster, units, cap, seed, chem } = data; const mine = tid === s.userTeam; const r = t.record;
  const c1 = hexOk(t.colors[0]) ?? 'var(--line2)', c2 = hexOk(t.colors[1]) ?? c1;
  const coaches: [string, string | null][] = [['Head coach', t.hc], ['Offensive coordinator', t.oc], ['Defensive coordinator', t.dc], ['Special teams coordinator', t.stc]];
  const seasons = [...new Set(s.picks.filter(p => !p.used).map(p => p.season))].sort((a, b) => a - b).slice(0, 3);
  const picks = s.picks.filter(p => p.owner === tid && !p.used && seasons.includes(p.season)).sort((a, b) => a.season - b.season || a.round - b.round || (a.pick ?? 999) - (b.pick ?? 999));
  const txs = s.transactions.map((x, i) => ({ x, i })).filter(o => o.x.team === tid).sort((a, b) => b.x.date.localeCompare(a.x.date) || a.i - b.i).slice(0, 14).map(o => o.x);
  const games = seasonGames(s).filter(g => g.home === tid || g.away === tid);
  const gcols: Col<Game>[] = [
    { key: 'wk', label: 'Week', render: g => (g.type === 'REG' ? g.week : gameLabel(g)) },
    { key: 'date', label: 'Date', render: g => shortDate(g.date) },
    { key: 'opp', label: 'Opponent', render: g => <><span class="dim">{g.home === tid ? 'vs' : 'at'} </span><TeamLink id={g.home === tid ? g.away : g.home} full /></> },
    { key: 'res', label: 'Result', render: g => { if (!g.played) return <span class="dim">{fmtTime(g.time) || fmtDate(g.date, false)}</span>; const us = g.home === tid ? g.homeScore! : g.awayScore!, them = g.home === tid ? g.awayScore! : g.homeScore!; return <><b class={us > them ? 'good' : us < them ? 'bad' : 'warn'}>{us > them ? 'W' : us < them ? 'L' : 'T'}</b> {us}-{them}{g.ot ? ' (OT)' : ''}</>; } },
  ];
  let lastPos = '';
  return (
    <div class="stack">
      <div class="home-teamhead" style={{ borderLeftColor: c1, '--home-c2': c2 } as any}>
        <div class="grow">
          <div class="nm">{t.name}</div>
          <div class="muted">{t.conf} {t.div} · {MARKET_LABEL[t.market] ?? ''} market · Stadium capacity {t.stadiumCapacity.toLocaleString('en-US')}{mine ? ' · Your club' : ''}</div>
        </div>
        <Stat v={recordStr(r)} l="Record" /><Stat v={seed ? `${seed}` : '-'} l={`${t.conf} seed`} /><Stat v={streakStr(r.streak)} l="Streak" /><Stat v={`${r.pf}-${r.pa}`} l="Points" />
        <Stat v={<Rt v={units.offense} />} l="Offense" /><Stat v={<Rt v={units.defense} />} l="Defense" /><Stat v={<Rt v={units.overall} />} l="Overall" />
        <Stat v={<Money v={cap.space} sign />} l="Cap space" />
        {mine ? <button class="btn" id="team-open-roster" onClick={() => go('roster')}>Manage your roster</button> : <button class="btn primary" id="team-propose-trade" onClick={() => go('trade', { team: tid })}>Propose trade</button>}
      </div>
      <div class="grid cols-3">
        <div class="stack">
          <Panel title="Coaches and schemes" flush>
            <div class="scroll-x"><table class="t plain">
              <thead><tr><th>Role</th><th>Coach</th><th class="r">Age</th><th class="r" title="Overall coaching rating">Rating</th></tr></thead>
              <tbody>{coaches.map(([label, cid]) => { const c = s.coaches[cid ?? '']; return <tr><td class="muted">{label}</td><td><CoachLink id={cid} /></td><td class="r">{c?.age ?? '-'}</td><td class="r">{c ? <Rt v={coachOverall(c)} /> : '-'}</td></tr>; })}</tbody>
            </table></div>
            <div style={{ padding: '6px 4px 4px' }}>
              <KV rows={[
                ['Offensive scheme', <><b>{SCHEME[t.offScheme]?.name ?? t.offScheme}</b><div class="muted small">{SCHEME[t.offScheme]?.blurb}</div></>],
                ['Defensive scheme', <><b>{SCHEME[t.defScheme]?.name ?? t.defScheme}</b><div class="muted small">{SCHEME[t.defScheme]?.blurb}</div></>],
              ]} />
            </div>
          </Panel>
          <Panel title="Owner and general manager">
            <KV rows={[
              ['Owner', <><b>{t.owner.name}</b><div class="muted small">{ownerTraits(t.owner).join(' · ')}</div></>],
              traitBar('Patience', t.owner.patience, 'Impatient', 'Patient'), traitBar('Spending', t.owner.spending, 'Frugal', 'Free spender'), traitBar('Involvement', t.owner.meddling, 'Hands-off', 'Hands-on'),
              ['General manager', <b>{mine ? `${s.gmProfile.name} (you)` : t.gm.name}</b>],
              ...(mine ? [] : [traitBar('Trade activity', t.gm.tradeFreq, 'Rarely trades', 'Trades often'), traitBar('Picks or veterans', t.gm.favorPicks, 'Prefers veterans', 'Prefers picks'), traitBar('Free agent spending', t.gm.faSpend, 'Cautious', 'Aggressive'), traitBar('Risk appetite', t.gm.risk, 'Plays it safe', 'Takes risks')]),
              ['Strategy', STRATEGY_LABEL[t.strategy ?? 'neutral']],
            ]} />
          </Panel>
          <Panel title="Unit ratings and cap">
            <KV rows={[
              ['Passing game', <Rt v={units.passOff} />], ['Running game', <Rt v={units.runOff} />], ['Pass protection', <Rt v={units.passPro} />],
              ['Pass rush', <Rt v={units.passRush} />], ['Run defense', <Rt v={units.runDef} />], ['Coverage', <Rt v={units.coverage} />], ['Special teams', <Rt v={units.specialTeams} />],
              ['Locker room chemistry', <span class="num">{chem} <span class="dim small">of 100</span></span>],
              [`Cap commitments (${cap.year})`, <><Money v={cap.commitments} /> <span class="dim small">of <Money v={cap.limit} /></span></>],
              ['Dead money', <Money v={cap.deadMoney} />],
              ['Fan interest', <span class="num">{t.finance.fanInterest} <span class="dim small">of 100</span></span>],
            ]} />
          </Panel>
          <Panel title="Draft picks owned" flush>
            <div class="scroll-x"><table class="t plain">
              <thead><tr><th>Draft</th><th class="r">Round</th><th class="r">Pick</th><th>Originally</th><th>Note</th></tr></thead>
              <tbody>
                {picks.map(p => <tr><td>{p.season}</td><td class="r">{p.round}</td><td class="r">{p.pick ?? <span class="dim">-</span>}</td><td>{p.orig === tid ? <span class="dim">Own</span> : <TeamLink id={p.orig} />}</td><td style={{ whiteSpace: 'normal' }} class="small">{p.comp ? 'Compensatory. ' : ''}{p.condition?.text ?? ''}</td></tr>)}
                {!picks.length && <tr><td colSpan={5} class="dim" style={{ padding: '10px' }}>No picks in the next three drafts.</td></tr>}
              </tbody>
            </table></div>
          </Panel>
        </div>
        <div class="stack col-span-2">
          <Panel title={`Roster (${roster.length})`} flush right={<span class="muted small">{s.settings.ratingsHidden ? 'Ratings are your scouts\' estimates' : 'True ratings'}</span>}>
            <div class="scroll-x" style={{ maxHeight: '720px', overflowY: 'auto' }}><table class="t">
              <thead><tr><th>Pos</th><th>Player</th><th class="r">Age</th><th class="r" title="Accrued seasons">Exp</th><th class="r" title="Overall rating">OVR</th><th class="r" title="Rating in your scheme">SCH</th><th class="r" title="Potential">POT</th><th>Status</th><th class="r" title="Average pay per year">Per year</th><th class="r" title="Contract years left, this year included">Years left</th></tr></thead>
              <tbody>{roster.map(({ p, v, left }) => {
                const head = p.pos !== lastPos ? <tr class="group" key={`g-${p.pos}`}><td colSpan={10}>{p.pos}</td></tr> : null; lastPos = p.pos;
                const st = STATUS[p.status];
                return [head, (
                  <tr key={p.id}>
                    <td class="muted">{p.pos}</td><td><PlayerLink id={p.id} />{p.onBlock ? <span class="info small"> on the block</span> : null}</td><td class="r">{Math.floor(p.age)}</td><td class="r">{p.exp}</td>
                    <td class="r"><Rt v={v.ovr} /></td><td class="r"><Rt v={v.schemeOvr} /></td><td class="r"><Rt v={v.pot} dim /></td>
                    <td>{st ? <Pill kind={st[1]}>{st[0]}</Pill> : null}{p.inj && !(st && /^Injured \(/.test(p.inj.desc)) ? <span class="bad small"> {p.inj.desc}{p.inj.seasonEnding ? ' (season)' : p.inj.weeksLeft ? ` (${p.inj.weeksLeft} wk)` : ''}</span> : !st ? <span class="dim">Active</span> : p.inj?.seasonEnding ? <span class="bad small"> out for the season</span> : null}</td>
                    <td class="r"><Money v={p.contract?.apy} /></td><td class="r">{p.contract ? Math.max(left, 0) : <span class="dim">-</span>}</td>
                  </tr>
                )];
              })}</tbody>
            </table></div>
          </Panel>
          <div class="grid cols-2">
            <Panel title="Schedule and results" flush><Table rows={games} cols={gcols} onRow={g => { if (g.played) go('game', { id: g.id }); }} rowKey={g => g.id} plain maxHeight={420} empty="No games on file." /></Panel>
            <Panel title="Recent transactions" flush right={<button class="btn sm" id="team-open-leaguetx" onClick={() => go('leaguetx')}>League log</button>}>
              <div style={{ maxHeight: '420px', overflowY: 'auto' }}>
                {txs.map(x => <div class="home-news"><div class="dim small">{fmtDate(x.date, false)} · {txKindLabel(x.kind)}</div><div>{x.text}</div>{(x.pids?.length ?? 0) > 0 && <div class="small">{x.pids!.filter(pid => s.players[pid]).map((pid, i) => <>{i > 0 ? ', ' : ''}<PlayerLink id={pid} short /></>)}</div>}</div>)}
                {!txs.length && <div class="dim" style={{ padding: '10px' }}>No transactions yet.</div>}
              </div>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
