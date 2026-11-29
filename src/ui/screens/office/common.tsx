// Shared helpers for the Front Office screens.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { GameState, Team } from '../../../engine/types';
import { capYear, leagueCap, teamCapSummary } from '../../../engine/cap';
import { wordGrade, gradeColor } from '../../../engine/people';
import { daysBetween, clamp } from '../../../engine/util';
import { go, store } from '../../store';

export const SUBS: [string, string][] = [['finances', 'Finances'], ['owner', 'Owner'], ['accounting', 'Accounting'], ['salaries', 'Salaries & Cap'], ['contracts', 'Contracts'], ['personnel', 'Personnel']];
/** Row of jump buttons to the other Front Office pages (the sub-tabs do the same; this keeps related pages one click away in context). */
export function OfficeNav({ here, links }: { here: string; links?: string[] }) {
  const list = SUBS.filter(([id]) => id !== here && (!links || links.includes(id)));
  return (
    <div class="office-nav">
      <span class="lead small">Related:</span>
      {list.map(([id, label]) => <button id={`office-nav-${id}`} class="btn sm" onClick={() => go(id)}>{label}</button>)}
    </div>
  );
}
export const version = () => store.version;
export const isOwnerGm = (s: GameState) => s.settings.role === 'OWNER_GM';

/** A rating shown as a coloured word (Poor … Legendary). */
export function Grade({ v }: { v: number | null | undefined }) {
  if (v == null || Number.isNaN(v)) return <span class="dim">-</span>;
  return <span class="office-grade" style={{ color: gradeColor(v) }} title={`${Math.round(v)} of 99`}>{wordGrade(v)}</span>;
}
/** Bar with an optional marker (for league averages). v and mark are on a 0..max scale. */
export function Track({ v, max = 99, color, mark }: { v: number; max?: number; color?: string; mark?: number }) {
  const pct = clamp((v / max) * 100, 0, 100);
  return <div class="office-track"><i style={{ width: `${pct}%`, background: color ?? 'var(--info)' }} />{mark != null && <b style={{ left: `calc(${clamp((mark / max) * 100, 0, 100)}% - 1px)` }} title="League average" />}</div>;
}
/** Button that asks for a second click before it acts. */
export function ConfirmButton({ id, label, confirm, onConfirm, danger, disabled, title, primary }: { id: string; label: string; confirm: string; onConfirm: () => void; danger?: boolean; disabled?: boolean; title?: string; primary?: boolean }) {
  const [armed, setArmed] = useState(false);
  if (!armed) return <button id={id} class={`btn sm ${danger ? 'danger' : ''} ${primary ? 'primary' : ''}`} disabled={disabled} title={title} onClick={e => { e.stopPropagation(); setArmed(true); }}>{label}</button>;
  return (
    <span class="row tight" onClick={e => e.stopPropagation()}>
      <button id={`${id}-confirm`} class={`btn sm ${danger ? 'danger' : 'primary'}`} onClick={() => { setArmed(false); onConfirm(); }}>{confirm}</button>
      <button id={`${id}-cancel`} class="btn sm" onClick={() => setArmed(false)}>Cancel</button>
    </span>
  );
}
export function Seg<T extends string>({ id, value, options, onChange }: { id: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return <span class="office-seg" id={id} role="group">{options.map(o => <button id={`${id}-${o.value}`} class={o.value === value ? 'on' : ''} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}</span>;
}
export const Note = ({ children }: { children: ComponentChildren }) => <div class="office-note">{children}</div>;
export const pct = (v: number, d = 0) => `${(v * 100).toFixed(d)}%`;
export const num = (v: number) => Math.round(v).toLocaleString('en-US');

export interface FinLine { key: string; label: string; why: string; ytd: number; proj: number; next: number }
export interface FinView {
  year: number; elapsed: number; total: number; scale: number; early: boolean;
  revenue: FinLine[]; expenses: FinLine[];
  rev: { ytd: number; proj: number; next: number }; exp: { ytd: number; proj: number; next: number };
  last: Team['finance']['history'][number] | undefined;
  homeGames: number; homeGamesTotal: number; nextBudget: number;
}
/**
 * Year-to-date books of a club plus two estimates: the books projected to the end of the league year (weekly items at the
 * pace so far, gate and merchandise per home game times the home schedule) and a rough estimate for the following year.
 */
export function financeView(s: GameState, t: Team): FinView {
  const f = t.finance, se = f.season; const cy = capYear(s);
  const start = [s.meta.startDate, `${cy}-03-10`].sort()[1], end = `${cy + 1}-03-10`;
  const total = Math.max(1, daysBetween(start, end)); const elapsed = clamp(daysBetween(start, s.date), 0, total);
  const early = elapsed < 7; const scale = early ? 0 : total / elapsed;
  const weeks = Math.max(1, elapsed / 7);
  const sched = s.games.filter(g => g.home === t.id && g.type === 'REG' && g.season === cy).length;
  const homeTotal = Math.max(sched || 8, se.homeGames);
  const perGate = se.homeGames ? se.gate / se.homeGames : t.stadiumCapacity * 0.92 * f.ticketPrice / 1e6;
  const perMerch = se.homeGames ? se.merch / se.homeGames : t.stadiumCapacity * 0.92 * 22 / 1e6 * (0.8 + f.fanInterest / 200);
  const regLeft = Math.max(0, homeTotal - se.homeGames);
  const growth = leagueCap(s, cy + 1) / Math.max(1, leagueCap(s, cy));
  const wk = (x: number) => (early ? 0 : (x / weeks) * 52);
  const nextCash = teamCapSummary(s, t.id, cy + 1).cash;
  const line = (key: string, label: string, why: string, ytd: number, proj: number, next: number): FinLine => ({ key, label, why, ytd, proj, next });
  const revenue = [
    line('gate', 'Gate receipts', 'Tickets sold at home games: attendance times your ticket price. Playoff home games sell at a premium.', se.gate, se.gate + perGate * regLeft, perGate * 8.5 * 1.03),
    line('media', 'Media and league revenue', 'The national television contract and shared league money, the same for every club, plus local media and sponsorship that grows with market size.', se.media, se.media * scale, wk(se.media) * growth),
    line('merch', 'Merchandise and concessions', 'Spending by fans at the stadium; it rises with attendance and fan interest.', se.merch, se.merch + perMerch * regLeft, perMerch * 8.5),
    line('playoff', 'Playoff revenue', 'The extra share from home playoff games. Nothing is assumed for games not yet earned.', se.playoff, se.playoff, 0),
  ];
  const expenses = [
    line('playerCash', 'Player cash', 'Cash actually paid to players this year: salaries plus bonuses in full when they are paid. This is what the owner\'s budget limits; it is not the same as the cap charge.', se.playerCash, se.playerCash * scale, nextCash),
    line('staffCash', 'Coaches and staff', 'Salaries of the coaches, coordinators, scout, trainer, strength coach and doctor, the assistants, and any buyouts of fired coaches.', se.staffCash, se.staffCash * scale, wk(se.staffCash)),
    line('scouting', 'Scouting', 'The college and pro scouting budgets, spent evenly through the year.', se.scouting, se.scouting * scale, f.scoutingCollege + f.scoutingPro),
    line('other', 'Stadium and operations', 'Running the stadium, the front office and team travel. Larger markets cost more.', se.other, se.other * scale, wk(se.other) * 1.03),
  ];
  const tot = (a: FinLine[]) => ({ ytd: a.reduce((x, l) => x + l.ytd, 0), proj: a.reduce((x, l) => x + l.proj, 0), next: a.reduce((x, l) => x + l.next, 0) });
  return { year: cy, elapsed, total, scale, early, revenue, expenses, rev: tot(revenue), exp: tot(expenses), last: f.history[f.history.length - 1], homeGames: se.homeGames, homeGamesTotal: homeTotal,
    nextBudget: Math.round(leagueCap(s, cy + 1) * (0.93 + t.owner.spending / 99 * 0.2) * 10) / 10 };
}
