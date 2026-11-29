import { useState } from 'preact/hooks';
import type { GameState, Player } from '../../../engine/types';
import { act, useGame } from '../../store';
import { Panel, Rt, Bar, PlayerLink, CoachLink, view } from '../../kit';
import { DEPTH_SLOTS, SLOT_POS, slotStarters, frontOf, autoDepth, teamUnitRatings, isUnavailable, type DepthSlot } from '../../../engine/depth';
import { SCHEME } from '../../../engine/schemes';
import { InjTag } from './common';

const SLOT_NAME: Record<DepthSlot, string> = {
  QB: 'Quarterback', RB: 'Running Back', FB: 'Fullback', WR: 'Wide Receiver', TE: 'Tight End', LT: 'Left Tackle', LG: 'Left Guard', C: 'Center', RG: 'Right Guard', RT: 'Right Tackle',
  EDGE: 'Edge Rusher', DT: 'Defensive Tackle', LB: 'Linebacker', CB: 'Cornerback', S: 'Safety', K: 'Kicker', P: 'Punter', LS: 'Long Snapper', KR: 'Kick Returner', PR: 'Punt Returner',
};
const UNITS: { title: string; slots: DepthSlot[] }[] = [
  { title: 'Offense', slots: ['QB', 'RB', 'FB', 'WR', 'TE', 'LT', 'LG', 'C', 'RG', 'RT'] },
  { title: 'Defense', slots: ['EDGE', 'DT', 'LB', 'CB', 'S'] },
  { title: 'Special Teams', slots: ['K', 'P', 'LS', 'KR', 'PR'] },
];

function edit(fn: (d: Record<string, string[]>, s: GameState) => void) {
  act(s => { const t = s.teams[s.userTeam]; t.depthLocked = true; for (const sl of DEPTH_SLOTS) t.depth[sl] ??= []; fn(t.depth, s); });
}

function Slot({ slot, mine, starters, editable }: { slot: DepthSlot; mine: Player[]; starters: number; editable: boolean }) {
  const s = useGame(); const t = s.teams[s.userTeam];
  const ids = (t.depth[slot] ?? []).filter(id => s.players[id]);
  const [over, setOver] = useState<number | null>(null); const [add, setAdd] = useState('');
  const eligible = mine.filter(p => SLOT_POS[slot].includes(p.pos) && !ids.includes(p.id)).sort((a, b) => view(b).schemeOvr - view(a).schemeOvr);
  const move = (from: number, to: number) => edit(d => { const a = d[slot]; if (from < 0 || to < 0 || from >= a.length || to >= a.length) return; const [x] = a.splice(from, 1); a.splice(to, 0, x); });
  const drop = (e: DragEvent, to: number) => {
    e.preventDefault(); setOver(null);
    const raw = e.dataTransfer?.getData('text/plain') ?? ''; const [fromSlot, pid] = raw.split('|');
    if (!pid) return;
    if (fromSlot === slot) { const from = ids.indexOf(pid); if (from >= 0) move(from, Math.min(to, ids.length - 1)); return; }
    const p = s.players[pid]; if (!p || !SLOT_POS[slot].includes(p.pos) || ids.includes(pid)) return;
    edit(d => { d[slot].splice(to, 0, pid); });
  };
  return (
    <div class="team-slot" onDragOver={editable ? e => e.preventDefault() : undefined} onDrop={editable ? e => drop(e, ids.length) : undefined}>
      <header><b>{slot}</b><span class="muted small">{SLOT_NAME[slot]}</span><span class="dim small" style={{ marginLeft: 'auto' }}>{starters ? `${starters} starter${starters > 1 ? 's' : ''}` : 'situational'}</span></header>
      <ol>
        {ids.map((id, i) => {
          const p = s.players[id]; const v = view(p); const out = isUnavailable(s, p, t.id);
          return (
            <li key={id} class={`${i < starters ? 'starter' : ''} ${over === i ? 'over' : ''}`} draggable={editable}
              onDragStart={e => { e.dataTransfer?.setData('text/plain', `${slot}|${id}`); }}
              onDragOver={editable ? e => { e.preventDefault(); e.stopPropagation(); setOver(i); } : undefined} onDragLeave={() => setOver(null)}
              onDrop={editable ? e => { e.stopPropagation(); drop(e, i); } : undefined}>
              <span class="dim num">{i + 1}</span>
              <span class="nm"><PlayerLink id={id} />{p.pos !== slot && <span class="dim small"> {p.pos}</span>} {(p.inj || out) && <InjTag p={p} />}</span>
              <span class="meta">
                <span title="Overall"><Rt v={v.ovr} /></span><span title="Rating in your scheme"><Rt v={v.schemeOvr} /></span><span class="dim" title="Age">{Math.floor(p.age)}</span>
                {editable && <span class="row tight">
                  <button class="btn sm" id={`depth-up-${slot}-${id}`} aria-label={`Move ${p.name} up at ${slot}`} disabled={i === 0} onClick={() => move(i, i - 1)}>▲</button>
                  <button class="btn sm" id={`depth-down-${slot}-${id}`} aria-label={`Move ${p.name} down at ${slot}`} disabled={i === ids.length - 1} onClick={() => move(i, i + 1)}>▼</button>
                  <button class="btn sm" id={`depth-remove-${slot}-${id}`} aria-label={`Remove ${p.name} from ${slot}`} title="Remove from this slot" onClick={() => edit(d => { d[slot] = d[slot].filter(x => x !== id); })}>✕</button>
                </span>}
              </span>
            </li>
          );
        })}
        {!ids.length && <li><span /><span class="bad">Nobody listed</span><span /></li>}
      </ol>
      {editable && (
        <div class="add">
          <select id={`depth-add-${slot}`} value={add} aria-label={`Player to add at ${slot}`} onChange={e => setAdd((e.target as HTMLSelectElement).value)}>
            <option value="">Add an eligible player…</option>
            {eligible.map(p => { const v = view(p); return <option value={p.id}>{p.pos} {p.name} — {v.ovr} overall, {v.schemeOvr} in scheme</option>; })}
          </select>
          <button class="btn sm" id={`depth-addbtn-${slot}`} disabled={!add} onClick={() => { const pid = add; setAdd(''); edit(d => { if (!d[slot].includes(pid)) d[slot].push(pid); }); }}>Add to {slot}</button>
        </div>
      )}
    </div>
  );
}

export function DepthChart() {
  const s = useGame(); const t = s.teams[s.userTeam];
  const staff = s.settings.auto.depthChart === 'staff';
  const starters = slotStarters(frontOf(t));
  const mine = Object.values(s.players).filter(p => p.team === t.id && p.status === 'A' && !isUnavailable(s, p, t.id));
  const listed = new Set<string>(); for (const sl of DEPTH_SLOTS) for (const id of t.depth[sl] ?? []) listed.add(id);
  const unlisted = mine.filter(p => !listed.has(p.id));
  let ur: ReturnType<typeof teamUnitRatings> | null = null; try { ur = teamUnitRatings(s, t.id); } catch { ur = null; }
  const off = SCHEME[t.offScheme], def = SCHEME[t.defScheme];
  const units: [string, number][] = ur ? [['Overall', ur.overall], ['Offense', ur.offense], ['Defense', ur.defense], ['Passing game', ur.passOff], ['Running game', ur.runOff], ['Pass protection', ur.passPro], ['Pass rush', ur.passRush], ['Run defense', ur.runDef], ['Coverage', ur.coverage], ['Special teams', ur.specialTeams]] : [];
  return (
    <div class="stack">
      <div class="grid cols-3">
        <Panel title={`Offense: ${off?.name ?? 'No scheme'}`} right={<span class="small muted">Coordinator <CoachLink id={t.oc} /></span>}><div class="muted">{off?.blurb ?? 'No offensive scheme is set.'}</div></Panel>
        <Panel title={`Defense: ${def?.name ?? 'No scheme'}`} right={<span class="small muted">Coordinator <CoachLink id={t.dc} /></span>}><div class="muted">{def?.blurb ?? 'No defensive scheme is set.'}</div><div class="small dim" style={{ marginTop: '4px' }}>Base front: {frontOf(t)}</div></Panel>
        <Panel title="Unit Ratings">
          <div class="team-attr">{units.map(([l, v]) => [<span class="muted">{l}</span>, <span class="n"><Rt v={v} /></span>, <Bar v={v} />])}</div>
        </Panel>
      </div>
      <Panel title="Who Sets the Lineup">
        {staff ? (
          <div class="row">
            <span>Head coach <CoachLink id={t.hc} /> sets the depth chart.</span>
            <button id="depth-takeover" class="btn primary" onClick={() => act(st => { st.settings.auto.depthChart = 'you'; st.teams[st.userTeam].depthLocked = true; })}>Take over the depth chart</button>
          </div>
        ) : (
          <div class="row">
            <span>You set the depth chart. Drag a player onto another to reorder, or use the arrows. Injured players drop out on their own and return to the bottom of their slot.</span>
            <button id="depth-reset" class="btn" onClick={() => act(st => { st.teams[st.userTeam].depthLocked = false; autoDepth(st, st.userTeam); })}>Reset to coach's suggestion</button>
            <button id="depth-handback" class="btn" onClick={() => act(st => { st.settings.auto.depthChart = 'staff'; st.teams[st.userTeam].depthLocked = false; autoDepth(st, st.userTeam); })}>Hand the depth chart back to the head coach</button>
          </div>
        )}
        <div class="small dim" style={{ marginTop: '4px' }}>Each line shows overall rating, rating in your scheme and age. Highlighted rows start.</div>
      </Panel>
      {UNITS.map(u => (
        <Panel title={u.title}>
          <div class="team-slots">{u.slots.map(sl => <Slot key={sl} slot={sl} mine={mine} starters={starters[sl]} editable={!staff} />)}</div>
        </Panel>
      ))}
      <Panel title={`Healthy Active Players Not on the Depth Chart (${unlisted.length})`}>
        {unlisted.length ? <div class="row">{unlisted.sort((a, b) => view(b).ovr - view(a).ovr).map(p => { const v = view(p); return <span class="pill">{p.pos} <PlayerLink id={p.id} /> <Rt v={v.ovr} /> / <Rt v={v.schemeOvr} /></span>; })}</div> : <span class="dim">Every healthy active player is listed somewhere.</span>}
      </Panel>
    </div>
  );
}
