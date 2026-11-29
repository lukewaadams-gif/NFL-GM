// Small helpers shared by the Home and League screens.
import type { ComponentChildren } from 'preact';
import { store } from '../../store';
import type { Game, GameState, OwnerProfile } from '../../../engine/types';

/** Store version, for useMemo keys: recompute only when the game changes. */
export const ver = () => store.version;

/** Plain names for screens, used on "Go to …" buttons. */
export const SCREEN_LABEL: Record<string, string> = {
  home: "Manager's Office", inbox: 'News & Mail', gmhistory: 'History', options: 'Manager Options',
  depth: 'Depth Chart', roster: 'Roster', injuries: 'Injuries', schedule: 'Schedule', teamstats: 'Team Stats', transactions: 'Transactions Log',
  finances: 'Finances', owner: 'Owner', accounting: 'Accounting', salaries: 'Salaries & Cap', contracts: 'Contracts', personnel: 'Personnel',
  players: 'Players', freeagents: 'Free Agents', waivers: 'Waiver Wire', trade: 'Trade Talks', shop: 'Shop a Player', tradepending: 'Pending Trades', tradelog: 'Trade Log',
  scouting: 'Scouting Assignments', watch: 'Watch List', prospects: 'Prospects', board: 'My Draft Board', draft: 'Draft Room',
  standings: 'Standings', scores: 'Scores & Schedule', leaders: 'League Leaders', teams: 'Teams', news: 'League News', leaguetx: 'League Transactions',
  player: 'Player Page', prospect: 'Prospect Page', coach: 'Coach Page', team: 'Team Page', game: 'Box Score', contract: 'Contract Talks', fired: 'Your Options',
};

export const pct3 = (v: number) => (v >= 1 ? '1.000' : v.toFixed(3).slice(1));
export const streakStr = (n: number) => (n > 0 ? `W${n}` : n < 0 ? `L${-n}` : '-');
export const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const fmtN = (v: number | undefined) => (v == null ? '0' : Number.isInteger(v) ? String(v) : v.toFixed(1));
export const fmtTime = (t?: string) => {
  if (!t || !/^\d\d:\d\d$/.test(t)) return '';
  const h = Number(t.slice(0, 2)); return `${((h + 11) % 12) + 1}:${t.slice(3)} ${h >= 12 ? 'PM' : 'AM'} ET`;
};
export const ROUND_LABEL: Record<string, string> = { WC: 'Wild Card', DIV: 'Divisional Round', CON: 'Conference Championship', SB: 'Super Bowl' };
export const gameLabel = (g: Game) => (g.type === 'REG' ? `Week ${g.week}` : ROUND_LABEL[g.type]);
export const PLAYOFF_LABEL: Record<string, string> = { WC: 'Lost in the Wild Card round', DIV: 'Lost in the Divisional round', CON: 'Lost the Conference Championship', SB: 'Lost the Super Bowl' };
export const playoffText = (p: string | null | undefined, champion?: boolean) => (champion ? 'Won the Super Bowl' : !p ? 'Missed the playoffs' : PLAYOFF_LABEL[p] ?? p);

const word = (v: number, hi: string, mid: string, lo: string) => (v >= 62 ? hi : v <= 42 ? lo : mid);
export const ownerTraits = (o: OwnerProfile) => [word(o.patience, 'Patient', 'Even-tempered', 'Impatient'), word(o.spending, 'Free spender', 'Spends in moderation', 'Frugal'), word(o.meddling, 'Hands-on', 'Involved now and then', 'Hands-off')];
export const MARKET_LABEL = ['', 'Small', 'Below average', 'Medium', 'Large', 'Very large'];
export const STRATEGY_LABEL: Record<string, string> = { contend: 'Contending', neutral: 'Middle of the road', rebuild: 'Rebuilding' };
export const hexOk = (c: string | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined);

/** Passer rating (NFL formula) from a stat line. */
export function passerRating(l: Record<string, number>): number {
  const att = l.att ?? 0; if (!att) return 0;
  const c = (x: number) => Math.max(0, Math.min(2.375, x));
  const a = c(((l.cmp ?? 0) / att - 0.3) * 5), b = c(((l.pyd ?? 0) / att - 3) * 0.25), t = c(((l.ptd ?? 0) / att) * 20), i = c(2.375 - ((l.int ?? 0) / att) * 25);
  return ((a + b + t + i) / 6) * 100;
}

export function Chip({ on, onClick, children, id, n }: { on: boolean; onClick: () => void; children: ComponentChildren; id?: string; n?: number }) {
  return <button id={id} class={`home-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick}>{children}{n ? <span class="n">{n}</span> : null}</button>;
}
export function Stat({ v, l }: { v: ComponentChildren; l: string }) { return <div class="home-stat"><div class="v">{v}</div><div class="l">{l}</div></div>; }

/** The season whose schedule is on file (after the new league year the last season's games stay until a new schedule exists). */
export const scheduleSeason = (s: GameState) => s.games.reduce((m, g) => Math.max(m, g.season), 0) || s.season;
export const seasonGames = (s: GameState) => { const y = scheduleSeason(s); return s.games.filter(g => g.season === y); };
/** The most recent season with games played, for stat displays. */
export const statSeason = (s: GameState) => (s.games.some(g => g.season === s.season && g.played) || s.season <= s.meta.season ? s.season : s.season - 1);
