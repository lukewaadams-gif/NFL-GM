import { useState } from 'preact/hooks';
import type { GameState, Player } from '../../../engine/types';
import { act, toast, useGame } from '../../store';
import { Panel, Rt, Money, Pill, PlayerLink, Table, view, ATTR_LABEL, posRank, type Col } from '../../kit';
import { capYear, playerCapHit, june1DesignationsLeft } from '../../../engine/cap';
import { rosterProblems, rosterCounts, irReturnsUsed, LIMITS, demoteToPS, promoteFromPS, placeOnIR, activateFromIR, inRegularSeason } from '../../../engine/roster';
import { MORALE_LABEL } from '../../../engine/morale';
import { suggestedFocus, skillKeys } from '../../../engine/development';
import { InjTag, ReleaseModal, report, yearsLeft, STATUS_LABEL } from './common';

type Zone = 'A' | 'PS' | 'IR';
const zoneOf = (p: Player): Zone => (p.status === 'A' ? 'A' : p.status === 'PS' ? 'PS' : 'IR');

function moveTo(pid: string, zone: Zone, s: GameState) {
  const p = s.players[pid]; if (!p) return; const from = zoneOf(p);
  if (from === zone) return;
  if (from === 'A' && zone === 'PS') report(act(st => demoteToPS(st, pid)), `${p.name} moved to the practice squad.`);
  else if (from === 'PS' && zone === 'A') report(act(st => promoteFromPS(st, pid)), `${p.name} signed to the active roster.`);
  else if (from === 'A' && zone === 'IR') report(act(st => placeOnIR(st, pid)), `${p.name} placed on injured reserve.`);
  else if (from === 'IR' && zone === 'A') report(act(st => activateFromIR(st, pid)), `${p.name} activated.`);
  else toast(from === 'PS' ? 'A practice squad player has to be promoted to the active roster before he can go on injured reserve.' : 'A player on a reserve list has to be activated before he can go to the practice squad.');
}

export function Roster() {
  const s = useGame(); const t = s.teams[s.userTeam]; const cy = capYear(s);
  const [release, setRelease] = useState<string | null>(null); const [over, setOver] = useState<Zone | null>(null);
  const mine = Object.values(s.players).filter(p => p.team === t.id && p.status !== 'FA' && p.status !== 'RET');
  const problems = rosterProblems(s, t.id); const counts = rosterCounts(s, t.id); const season = inRegularSeason(s);
  const focusOn = s.settings.auto.trainingFocus === 'you';
  const vs = new Map(mine.map(p => [p.id, view(p)]));
  const V = (p: Player) => vs.get(p.id)!;

  const cols = (zone: Zone): Col<Player>[] => {
    const c: Col<Player>[] = [
      { key: 'pos', label: 'Pos', sort: p => posRank(p.pos) * 100 - V(p).ovr, render: p => p.pos },
      { key: 'name', label: 'Name', sort: p => p.last, render: p => <PlayerLink id={p.id} /> },
      { key: 'age', label: 'Age', align: 'r', sort: p => p.age, render: p => Math.floor(p.age) },
      { key: 'exp', label: 'Exp', title: 'Seasons of experience', align: 'r', sort: p => p.exp, render: p => (p.exp ? p.exp : 'R') },
      { key: 'ovr', label: 'OVR', title: 'Overall rating', align: 'r', sort: p => V(p).ovr, render: p => <Rt v={V(p).ovr} /> },
      { key: 'sch', label: 'SCH', title: 'Rating in your scheme', align: 'r', sort: p => V(p).schemeOvr, render: p => <Rt v={V(p).schemeOvr} /> },
      { key: 'pot', label: 'POT', title: 'Potential', align: 'r', sort: p => V(p).pot, render: p => <Rt v={V(p).pot} dim /> },
      { key: 'cap', label: `${cy} Cap`, title: 'Cap hit this league year', align: 'r', sort: p => playerCapHit(p, cy), render: p => <Money v={playerCapHit(p, cy)} d={2} /> },
      { key: 'yrs', label: 'Yrs', title: 'Contract years left including this one', align: 'r', sort: p => yearsLeft(s, p), render: p => yearsLeft(s, p) || '-' },
      { key: 'morale', label: 'Morale', sort: p => p.morale, render: p => <span class={p.morale < 35 ? 'bad' : p.morale < 50 ? 'warn' : p.morale >= 70 ? 'good' : ''} title={(p.moraleNotes ?? []).join(' ')}>{MORALE_LABEL(p.morale)}{p.holdout ? ' (holdout)' : p.tradeRequest ? ' (wants a trade)' : ''}</span> },
      { key: 'status', label: 'Status', sort: p => (p.inj ? (p.inj.weeksLeft ?? 0) + 1 : 0), render: p => (p.inj || p.status === 'SUSP' ? <InjTag p={p} /> : zone === 'IR' ? <span class="muted">{STATUS_LABEL[p.status]}</span> : <span class="dim">Healthy</span>) },
    ];
    if (focusOn) c.push({
      key: 'focus', label: 'Training Focus', render: p => {
        const sug = suggestedFocus(s, p);
        return (
          <select id={`focus-${p.id}`} value={p.trainingFocus ?? ''} title={`Staff would choose ${ATTR_LABEL[sug] ?? sug}`} onClick={e => e.stopPropagation()} onChange={e => { const v = (e.target as HTMLSelectElement).value; act(st => { st.players[p.id].trainingFocus = v || null; }); }}>
            <option value="">Staff decides ({ATTR_LABEL[sug] ?? sug})</option>
            {skillKeys(s, p).map(k => <option value={k}>{ATTR_LABEL[k] ?? k}</option>)}
          </select>
        );
      },
    });
    c.push({
      key: 'act', label: 'Actions', render: p => (
        <span class="row tight" style={{ flexWrap: 'nowrap' }}>
          {zone === 'A' && season && <button class="btn sm" id={`ps-${p.id}`} title="Move to the practice squad" onClick={() => moveTo(p.id, 'PS', s)}>To PS</button>}
          {zone === 'A' && p.inj && <button class="btn sm" id={`ir-${p.id}`} title="Place on injured reserve" onClick={() => moveTo(p.id, 'IR', s)}>To IR</button>}
          {zone === 'PS' && <button class="btn sm" id={`promote-${p.id}`} title="Sign to the 53-man active roster" onClick={() => moveTo(p.id, 'A', s)}>Promote</button>}
          {zone === 'IR' && p.status === 'IR' && <button class="btn sm" id={`activate-${p.id}`} disabled={(p.inj?.weeksLeft ?? 0) > 0} title={(p.inj?.weeksLeft ?? 0) > 0 ? 'Not healthy yet' : undefined} onClick={() => moveTo(p.id, 'A', s)}>Activate</button>}
          <button class="btn sm danger" id={`release-${p.id}`} onClick={() => setRelease(p.id)}>Release</button>
        </span>
      ),
    });
    return c;
  };
  const rowProps = (p: Player) => ({ draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer?.setData('text/plain', p.id); } });
  const zoneProps = (z: Zone) => ({
    class: `team-dropzone ${over === z ? 'over' : ''}`,
    onDragOver: (e: DragEvent) => { e.preventDefault(); if (over !== z) setOver(z); },
    onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(null); },
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(null); const pid = e.dataTransfer?.getData('text/plain'); if (pid) moveTo(pid, z, s); },
  });
  const list = (z: Zone) => mine.filter(p => zoneOf(p) === z);
  const active = list('A'), ps = list('PS'), res = list('IR');
  const capTotal = (l: Player[]) => l.reduce((a, p) => a + playerCapHit(p, cy), 0);
  return (
    <div>
      {problems.length > 0 && <div class="team-warn" role="alert"><b class="warn">Roster problems to fix</b><ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>{problems.map(x => <li>{x}</li>)}</ul></div>}
      <Panel title="Roster Summary">
        <div class="row" style={{ gap: '18px' }}>
          <span>Active <b class={season && counts.active > LIMITS.active ? 'bad' : ''}>{counts.active}</b>{season ? `/${LIMITS.active}` : ''}</span>
          <span>Practice squad <b class={counts.ps > LIMITS.ps ? 'bad' : ''}>{counts.ps}</b>/{LIMITS.ps}</span>
          <span>Reserve lists <b>{counts.ir + counts.other}</b></span>
          <span>Total under contract <b>{counts.total}</b>{!season && <span class="muted"> (offseason limit {LIMITS.offseason})</span>}</span>
          <span>Injured reserve returns used <b>{irReturnsUsed(s, t.id)}</b> of {LIMITS.irReturns}</span>
          <span>Post-June 1 designations left <b>{june1DesignationsLeft(s, t.id)}</b></span>
          <span class="dim small">Drag a player to another panel to move him, or use the buttons in his row.</span>
        </div>
      </Panel>
      <div class={`team-roster ${focusOn ? 'wide' : ''}`} style={{ marginTop: '12px' }}>
        <div {...zoneProps('A')}>
          <Panel title={season ? `Active Roster (${active.length}/${LIMITS.active})` : `Roster (${active.length}; offseason limit ${LIMITS.offseason})`} right={<span class="small muted">Cap <Money v={capTotal(active)} /></span>} flush>
            <Table rows={active} cols={cols('A')} initialSort="pos" desc={false} rowKey={p => p.id} rowProps={rowProps} empty="No active players." />
          </Panel>
        </div>
        <div class="stack">
          <div {...zoneProps('PS')}>
            <Panel title={`Practice Squad (${ps.length}/${LIMITS.ps})`} right={<span class="small muted">Cap <Money v={capTotal(ps)} /></span>} flush>
              <Table rows={ps} cols={cols('PS')} initialSort="pos" desc={false} rowKey={p => p.id} rowProps={rowProps} empty={season ? 'Nobody on the practice squad. Drag a young player here or sign one from the free agent list.' : 'Practice squads only exist during the season.'} />
            </Panel>
          </div>
          <div {...zoneProps('IR')}>
            <Panel title={`Injured Reserve and Other Reserve Lists (${res.length})`} right={<Pill>{irReturnsUsed(s, t.id)} of {LIMITS.irReturns} returns used</Pill>} flush>
              <Table rows={res} cols={cols('IR')} initialSort="pos" desc={false} rowKey={p => p.id} rowProps={rowProps} empty="Nobody on a reserve list. Drag an injured player here to free his roster spot." />
            </Panel>
          </div>
        </div>
      </div>
      {release && <ReleaseModal pid={release} onClose={() => setRelease(null)} />}
    </div>
  );
}
