// Shared UI building blocks. Screens should compose these rather than restyle from scratch.
import type { ComponentChildren } from 'preact';
import { useState, useMemo } from 'preact/hooks';
import { go, goPlayer, goTeam, G } from './store';
import { fmtMoney } from '../engine/util';
import { shown } from '../engine/scouting';
import type { Player, Prospect } from '../engine/types';

export const ratingColor = (v: number) => (v >= 90 ? '#5ad1ff' : v >= 82 ? '#2fd4c0' : v >= 74 ? '#49d36b' : v >= 66 ? '#b9d34a' : v >= 58 ? '#e2c044' : v >= 50 ? '#f09a3e' : '#ef5350');

/** A 0-99 rating, coloured by level. */
export function Rt({ v, dim }: { v: number | null | undefined; dim?: boolean }) {
  if (v == null || Number.isNaN(v)) return <span class="dim">-</span>;
  return <span class="rt" style={{ color: ratingColor(v), opacity: dim ? 0.7 : 1 }}>{Math.round(v)}</span>;
}
export function Bar({ v, max = 99, color }: { v: number; max?: number; color?: string }) {
  const pct = Math.max(0, Math.min(100, (v / max) * 100));
  return <div class="bar"><i style={{ width: `${pct}%`, background: color ?? ratingColor(v) }} /></div>;
}
export function Money({ v, d = 1, sign }: { v: number | null | undefined; d?: number; sign?: boolean }) {
  if (v == null) return <span class="dim">-</span>;
  const cls = sign ? (v < 0 ? 'bad' : v > 0 ? 'good' : '') : '';
  return <span class={`num ${cls}`}>{v < 0 ? '-' : ''}{fmtMoney(Math.abs(v), d)}</span>;
}
export function Pill({ children, kind }: { children: ComponentChildren; kind?: 'good' | 'bad' | 'warn' | 'info' }) {
  return <span class={`pill ${kind ?? ''}`}>{children}</span>;
}
export function PlayerLink({ id, name, short }: { id: string; name?: string; short?: boolean }) {
  const s = G();
  const p = s.players[id] ?? s.prospects[id];
  let label = name ?? (p ? p.name : id);
  if (!name && short && p && 'first' in p) label = `${(p as Player).first[0]}. ${(p as Player).last}`;
  const open = (e: Event) => { e.stopPropagation(); if (s.players[id]) goPlayer(id); else go('prospect', { id }); };
  return <a class="link" onClick={open}>{label}</a>;
}
export function TeamLink({ id, full }: { id: string | null | undefined; full?: boolean }) {
  const t = id ? G().teams[id] : null;
  if (!t) return <span class="dim">Free agent</span>;
  return <a class="link" onClick={e => { e.stopPropagation(); goTeam(t.id); }}>{full ? t.name : t.id}</a>;
}
export function CoachLink({ id }: { id: string | null | undefined }) {
  const c = id ? G().coaches[id] : null;
  if (!c) return <span class="dim">Vacant</span>;
  return <a class="link" onClick={() => go('coach', { id: c.id })}>{c.name}</a>;
}
/** Ratings as the user is allowed to see them (scout estimate or truth, per settings). */
export const view = (p: Player | Prospect) => shown(G(), p);

export function Panel({ title, right, children, flush, class: cls }: { title?: ComponentChildren; right?: ComponentChildren; children: ComponentChildren; flush?: boolean; class?: string }) {
  return (
    <section class={`panel ${cls ?? ''}`}>
      {(title || right) && <div class="ph"><h3>{title}</h3>{right}</div>}
      <div class={`pb ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}
export function KV({ rows }: { rows: [ComponentChildren, ComponentChildren][] }) {
  return <div class="kv">{rows.map(([k, v]) => [<div class="k">{k}</div>, <div>{v}</div>])}</div>;
}

export interface Col<T> { key: string; label: ComponentChildren; title?: string; align?: 'r' | 'c'; sort?: (row: T) => number | string; render: (row: T, i: number) => ComponentChildren; width?: string }
interface TableProps<T> {
  rows: T[]; cols: Col<T>[]; initialSort?: string; desc?: boolean; onRow?: (row: T) => void; selected?: (row: T) => boolean; max?: number;
  rowKey?: (row: T) => string; plain?: boolean; empty?: string; rowProps?: (row: T) => Record<string, any>; maxHeight?: number | string;
}
/** Sortable dense table. Click a header to sort; click again to reverse. */
export function Table<T>(props: TableProps<T>) {
  const { rows, cols, initialSort, desc = true, onRow, selected, max, rowKey, plain, empty, rowProps, maxHeight } = props;
  const [sort, setSort] = useState<{ key: string | undefined; desc: boolean }>({ key: initialSort, desc });
  const sorted = useMemo(() => {
    const c = cols.find(x => x.key === sort.key);
    if (!c || !c.sort) return rows;
    const f = c.sort;
    return rows.slice().sort((a, b) => {
      const x = f(a), y = f(b);
      const r = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : (x as number) - (y as number);
      return sort.desc ? -r : r;
    });
  }, [rows, cols, sort]);
  const [limit, setLimit] = useState(max ?? 100000);
  const list = sorted.slice(0, limit);
  const head = (c: Col<T>) => {
    const arrow = sort.key === c.key ? (sort.desc ? ' ▾' : ' ▴') : '';
    const click = () => { if (c.sort) setSort(s => ({ key: c.key, desc: s.key === c.key ? !s.desc : true })); };
    return <th class={`${c.align ?? ''} ${c.sort ? 'sortable' : ''}`} title={c.title} style={c.width ? { width: c.width } : undefined} onClick={click}>{c.label}{arrow}</th>;
  };
  return (
    <div class="scroll-x" style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}>
      <table class={`t ${plain ? 'plain' : ''}`}>
        <thead><tr>{cols.map(head)}</tr></thead>
        <tbody>
          {list.map((r, i) => (
            <tr key={rowKey ? rowKey(r) : i} class={selected && selected(r) ? 'sel' : ''} style={onRow ? { cursor: 'pointer' } : undefined} onClick={() => onRow && onRow(r)} {...(rowProps ? rowProps(r) : {})}>
              {cols.map(c => <td class={c.align ?? ''}>{c.render(r, i)}</td>)}
            </tr>
          ))}
          {!list.length && <tr><td colSpan={cols.length} class="dim" style={{ padding: '10px' }}>{empty ?? 'Nothing to show.'}</td></tr>}
        </tbody>
      </table>
      {sorted.length > limit && <div class="row" style={{ padding: '6px' }}><button class="btn sm" onClick={() => setLimit(l => l + (max ?? 100))}>Show more ({sorted.length - limit} more)</button></div>}
    </div>
  );
}
export function Modal({ title, onClose, children, wide }: { title: ComponentChildren; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  return (
    <div class="modal-bg" onClick={onClose}>
      <div class="modal" style={wide ? { width: 'min(1000px, 100%)' } : undefined} onClick={e => e.stopPropagation()}>
        <div class="ph"><h3>{title}</h3><button class="iconbtn" aria-label="Close" onClick={onClose}>✕</button></div>
        <div class="pb">{children}</div>
      </div>
    </div>
  );
}
export function Select<T extends string | number>({ value, options, onChange, id, title }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; id?: string; title?: string }) {
  const change = (e: Event) => {
    const raw = (e.target as HTMLSelectElement).value;
    const o = options.find(x => String(x.value) === raw);
    if (o) onChange(o.value);
  };
  return <select id={id} title={title} value={String(value)} onChange={change}>{options.map(o => <option value={String(o.value)}>{o.label}</option>)}</select>;
}
/** Money input with step buttons, as used on offer screens. Values are in $ millions. */
export function Stepper({ value, onChange, steps = [1, 0.1], min = 0, max = 999, id }: { value: number; onChange: (v: number) => void; steps?: number[]; min?: number; max?: number; id?: string }) {
  const set = (v: number) => onChange(Math.round(Math.max(min, Math.min(max, v)) * 1000) / 1000);
  const label = (st: number) => (st >= 1 ? `$${st}M` : `$${Math.round(st * 1000)}K`);
  return (
    <span class="row tight">
      {steps.map(st => <button class="btn sm" onClick={() => set(value - st)}>-{label(st)}</button>)}
      <input id={id} type="number" class="num" style={{ width: '86px', textAlign: 'right' }} step="0.05" value={value} onChange={e => set(Number((e.target as HTMLInputElement).value) || 0)} />
      {steps.slice().reverse().map(st => <button class="btn sm" onClick={() => set(value + st)}>+{label(st)}</button>)}
    </span>
  );
}
/** Tiny line chart for rating and attendance history. */
export function Spark({ values, w = 220, h = 54, color = 'var(--info)', min, max }: { values: number[]; w?: number; h?: number; color?: string; min?: number; max?: number }) {
  if (values.length < 2) return <div class="dim small">Not enough history yet.</div>;
  const lo = min ?? Math.min(...values), hi = max ?? Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (w - 8) + 4},${h - 6 - ((v - lo) / span) * (h - 12)}`).join(' ');
  return (
    <svg class="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img">
      <polyline points={pts} fill="none" stroke={color} stroke-width="2" />
      <text x={w - 2} y="10" text-anchor="end" font-size="10" fill="var(--fg3)">{Math.round(hi)}</text>
      <text x={w - 2} y={h - 1} text-anchor="end" font-size="10" fill="var(--fg3)">{Math.round(lo)}</text>
    </svg>
  );
}
export const POS_ORDER = ['QB', 'RB', 'FB', 'WR', 'TE', 'OT', 'OG', 'C', 'EDGE', 'DT', 'LB', 'CB', 'S', 'K', 'P', 'LS'];
export const posRank = (p: string) => POS_ORDER.indexOf(p);
export const ATTR_LABEL: Record<string, string> = {
  arm: 'Arm Strength', sac: 'Short Accuracy', mac: 'Medium Accuracy', dac: 'Deep Accuracy', pkt: 'Pocket Presence', dec: 'Decision Making', mob: 'Mobility', run: 'Designed Runs',
  vis: 'Vision', elu: 'Elusiveness', pwr: 'Power', rec: 'Receiving', pbk: 'Pass Blocking', bsec: 'Ball Security', rte: 'Route Running', hnd: 'Hands', rel: 'Release', cit: 'Contested Catch', yac: 'After the Catch', blk: 'Blocking',
  rbk: 'Run Blocking', zon: 'Zone Mobility', anc: 'Anchor', tec: 'Technique', prs: 'Pass Rush', bnd: 'Bend', pmv: 'Power Moves', rdf: 'Run Defense', tck: 'Tackling', drp: 'Coverage Drops', shd: 'Block Shedding',
  cov: 'Coverage', blz: 'Blitzing', ins: 'Instincts', man: 'Man Coverage', zcv: 'Zone Coverage', prc: 'Press', bsk: 'Ball Skills', rng: 'Range', kpw: 'Kick Power', kac: 'Kick Accuracy', ppw: 'Punt Power', pac: 'Punt Accuracy', snp: 'Snapping',
  spd: 'Speed', str: 'Strength', agi: 'Agility', awr: 'Awareness',
};
export const PERS_LABEL: Record<string, string> = { leadership: 'Leadership', workEthic: 'Work Ethic', loyalty: 'Loyalty', greed: 'Greed', winner: 'Wants to Win', intelligence: 'Football IQ', temperament: 'Temperament', durability: 'Durability' };
