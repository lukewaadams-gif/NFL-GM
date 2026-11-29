// Shared helpers for the trade, scouting and draft screens.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { GameState, TradeAsset, TradeProposal, Player, DraftPick, Prospect } from '../../../engine/types';
import { describeAsset, nextDraftSeason } from '../../../engine/value';
import { playerCapHit, lastContractYear } from '../../../engine/cap';
import { leagueYear, fmtMoney } from '../../../engine/util';
import { PlayerLink, Rt, view } from '../../kit';

export const ORD = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];
export type PickAsset = Extract<TradeAsset, { t: 'pick' }>;
export type PlayerAsset = Extract<TradeAsset, { t: 'player' }>;
export const assetKey = (a: TradeAsset) => (a.t === 'player' ? `p:${a.pid}` : `k:${a.season}-${a.round}-${a.orig}`);
export const sameAsset = (a: TradeAsset, b: TradeAsset) => assetKey(a) === assetKey(b);
export const pickAsset = (k: { season: number; round: number; orig: string }): PickAsset => ({ t: 'pick', season: k.season, round: k.round, orig: k.orig });
export const pickParam = (k: { season: number; round: number; orig: string }) => `${k.season}-${k.round}-${k.orig}`;
export function parsePickParam(v: unknown): PickAsset | null {
  const m = /^(\d{4})-(\d)-([A-Z0-9]+)$/.exec(String(v ?? '')); return m ? { t: 'pick', season: Number(m[1]), round: Number(m[2]), orig: m[3] } : null;
}

/** Unused picks a club owns in the next draft and up to three years out (one row per season/round/original club). */
export function teamPicks(s: GameState, team: string): DraftPick[] {
  const next = nextDraftSeason(s); const seen = new Set<string>(); const out: DraftPick[] = [];
  for (const k of s.picks) {
    if (k.owner !== team || k.used || k.season < next || k.season > next + 3) continue;
    const key = pickParam(k); if (seen.has(key)) continue; seen.add(key); out.push(k);
  }
  return out.sort((a, b) => a.season - b.season || a.round - b.round || (a.pick ?? 999) - (b.pick ?? 999));
}
/** Players a club can put in a deal (active roster and injured reserve). */
export const tradeablePlayers = (s: GameState, team: string, all: Player[]) => all.filter(p => p.team === team && (p.status === 'A' || p.status === 'IR'));

export function contractSummary(s: GameState, p: Player): string {
  const c = p.contract; if (!c) return 'No contract';
  const y = leagueYear(s.date); const hit = playerCapHit(p, y); const last = lastContractYear(c);
  return `${fmtMoney(hit)} cap hit in ${y}, signed through ${last}${c.rookie ? ' (rookie deal)' : ''}${c.ntc ? ', no-trade clause' : ''}`;
}
/** One line of production from the latest season with numbers. */
export function keyStat(s: GameState, p: Player): string {
  const years = Object.keys(p.stats ?? {}).sort().reverse(); const yr = years.find(y => (p.stats[y]?.g ?? 0) > 0);
  if (!yr) return 'No games played yet';
  const l = p.stats[yr]; const n = (k: string) => Math.round(l[k] ?? 0); let t: string;
  switch (p.pos) {
    case 'QB': t = `${n('pyd')} passing yards, ${n('ptd')} touchdowns, ${n('int')} interceptions`; break;
    case 'RB': case 'FB': t = `${n('ryd')} rushing yards, ${n('rtd')} touchdowns, ${n('rec')} catches`; break;
    case 'WR': case 'TE': t = `${n('rec')} catches, ${n('recyd')} yards, ${n('rectd')} touchdowns`; break;
    case 'OT': case 'OG': case 'C': case 'LS': t = `${n('gs')} starts in ${n('g')} games`; break;
    case 'EDGE': case 'DT': t = `${(l.sacks ?? 0).toFixed(1)} sacks, ${n('tkl')} tackles`; break;
    case 'LB': t = `${n('tkl')} tackles, ${(l.sacks ?? 0).toFixed(1)} sacks`; break;
    case 'CB': case 'S': t = `${n('ints')} interceptions, ${n('pd')} passes defended, ${n('tkl')} tackles`; break;
    case 'K': t = `${n('fgm')} of ${n('fga')} field goals`; break;
    default: t = l.punts ? `${((l.puntyd ?? 0) / l.punts).toFixed(1)} yards per punt` : `${n('g')} games`;
  }
  return `${yr}: ${t}`;
}

/** Row props that make a table row draggable as a trade asset. */
export const dragProps = (a: TradeAsset) => ({ draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer?.setData('text/plain', JSON.stringify(a)); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'; } });
export function DropBox({ onAsset, children, id }: { onAsset: (a: TradeAsset) => void; children: ComponentChildren; id?: string }) {
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => {
    e.preventDefault(); setOver(false);
    try { const a = JSON.parse(e.dataTransfer?.getData('text/plain') ?? ''); if (a && (a.t === 'player' || a.t === 'pick')) onAsset(a); } catch { /* not an asset */ }
  };
  return <div id={id} class={`drop ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>{children}</div>;
}

/** One asset as a line of text with links and the scout's numbers. */
export function AssetLine({ s, a, holder }: { s: GameState; a: TradeAsset; holder?: string }) {
  if (a.t === 'pick') return <span>{cap1(describeAsset(s, a, holder))}</span>;
  const p = s.players[a.pid]; if (!p) return <span class="dim">Unknown player</span>;
  const v = view(p);
  return <span><span class="muted">{p.pos}</span> <PlayerLink id={p.id} /> <span class="dim">{Math.floor(p.age)}</span> <Rt v={v.ovr} /> / <Rt v={v.schemeOvr} />{a.paidDown ? <span class="muted"> · sender pays {fmtMoney(a.paidDown)}</span> : null}</span>;
}
export const cap1 = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const listText = (xs: string[]) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
export const an = (x: string) => (/^\d/.test(x) ? 'a ' + x : x);

/** The two sides of a proposal as the user sees them. */
export function userSides(s: GameState, pr: TradeProposal): { other: string; mine: TradeAsset[]; theirs: TradeAsset[] } {
  return pr.from === s.userTeam ? { other: pr.to, mine: pr.give, theirs: pr.get } : { other: pr.from, mine: pr.get, theirs: pr.give };
}
export const isProspectRec = (x: Player | Prospect): x is Prospect => (x as Prospect).school !== undefined && (x as Player).status === undefined;
export const VERDICT: Record<string, { label: string; kind: 'good' | 'bad' | 'warn' }> = { for: { label: 'In favour', kind: 'good' }, against: { label: 'Against', kind: 'bad' }, neutral: { label: 'On the fence', kind: 'warn' } };
