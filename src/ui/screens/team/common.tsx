// Helpers shared by the team, player and market screens.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { GameState, Player, SeasonStatLine } from '../../../engine/types';
import { act, toast, useGame } from '../../store';
import { Modal, Money, Pill, PlayerLink } from '../../kit';
import { capYear, releaseImpact, afterJune1 } from '../../../engine/cap';
import { releasePlayer } from '../../../engine/roster';

export const STATUS_LABEL: Record<string, string> = { A: 'Active', PS: 'Practice Squad', IR: 'Injured Reserve', PUP: 'Physically Unable to Perform', SUSP: 'Suspended', FA: 'Free Agent', RET: 'Retired', DRAFT: 'Draft Pick' };

/** Show the engine's reason when an action is refused; optionally confirm success. Returns true when it worked. */
export function report(r: { ok: boolean; reason?: string }, okText?: string): boolean {
  if (!r.ok) toast(r.reason ?? 'That move is not allowed.'); else if (okText) toast(okText);
  return r.ok;
}

/** Seasons left on a player's deal(s) from the current league year on (void years do not count). */
export function yearsLeft(s: GameState, p: Player): number {
  const cy = capYear(s); let n = 0; if (!p.team) return 0;
  for (const c of [p.contract, p.extension]) if (c) for (const y of c.years) if (!y.void && y.y >= cy) n++;
  return n;
}
export function contractLine(s: GameState, p: Player): string {
  const c = p.team ? p.contract : undefined; if (!c) return 'No contract';
  const real = c.years.filter(y => !y.void); const last = real.length ? real[real.length - 1].y : c.signed;
  return `${real.length} year${real.length === 1 ? '' : 's'}, $${c.total.toFixed(1)}M total, $${c.apy.toFixed(2)}M a year, through ${last}`;
}

export function injuryText(p: Player): string {
  const i = p.inj; if (!i) return '';
  const left = i.seasonEnding ? 'out for the season' : i.weeksLeft != null ? (i.weeksLeft <= 0 ? 'ready to return' : `${i.weeksLeft} week${i.weeksLeft === 1 ? '' : 's'}`) : 'week to week';
  return `${i.desc} (${left})`;
}
export function InjTag({ p, long }: { p: Player; long?: boolean }) {
  if (p.status === 'SUSP') return <Pill kind="warn">Suspended{p.inj?.weeksLeft ? ` ${p.inj.weeksLeft}w` : ''}</Pill>;
  if (!p.inj) return null;
  const ready = (p.inj.weeksLeft ?? 1) <= 0 && !p.inj.seasonEnding;
  return <span title={injuryText(p)}><Pill kind={ready ? 'good' : 'bad'}>{long ? injuryText(p) : p.inj.seasonEnding ? 'Out for season' : ready ? 'Ready' : `Injured ${p.inj.weeksLeft ?? '?'}w`}</Pill></span>;
}

export function Tabs<T extends string>({ tabs, value, onChange, id }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void; id: string }) {
  return <div class="team-tabs" role="tablist">{tabs.map(t => <button id={`${id}-${t.id}`} role="tab" aria-selected={t.id === value} class={t.id === value ? 'on' : ''} onClick={() => onChange(t.id)}>{t.label}</button>)}</div>;
}
export function Big({ label, children }: { label: string; children: ComponentChildren }) {
  return <div><div class="n">{children}</div><div class="l">{label}</div></div>;
}

// ---- statistics
export type StatCol = [key: string, label: string, title?: string];
export const SIM_COLS: StatCol[] = [
  ['g', 'G', 'Games'], ['gs', 'GS', 'Games started'], ['snaps', 'Snaps'],
  ['cmp', 'Cmp', 'Completions'], ['att', 'Att', 'Pass attempts'], ['pyd', 'Pass Yds'], ['ptd', 'Pass TD'], ['int', 'Int', 'Interceptions thrown'], ['sk', 'Sacked'],
  ['car', 'Car', 'Carries'], ['ryd', 'Rush Yds'], ['rtd', 'Rush TD'],
  ['tgt', 'Tgt', 'Targets'], ['rec', 'Rec', 'Receptions'], ['recyd', 'Rec Yds'], ['rectd', 'Rec TD'], ['fum', 'Fum', 'Fumbles'], ['fuml', 'Lost', 'Fumbles lost'],
  ['pressuresAllowed', 'Pressures Allowed'], ['sacksAllowed', 'Sacks Allowed'],
  ['tkl', 'Tkl', 'Tackles'], ['tfl', 'TFL', 'Tackles for loss'], ['sacks', 'Sacks'], ['qbh', 'QB Hits'], ['ints', 'Int', 'Interceptions'], ['pd', 'PD', 'Passes defended'], ['ff', 'FF', 'Forced fumbles'], ['fr', 'FR', 'Fumble recoveries'], ['dtd', 'Def TD'],
  ['fgm', 'FGM', 'Field goals made'], ['fga', 'FGA', 'Field goals attempted'], ['fgLong', 'Long'], ['xpm', 'XPM', 'Extra points made'], ['xpa', 'XPA', 'Extra points attempted'],
  ['punts', 'Punts'], ['puntyd', 'Punt Yds'], ['kr', 'KR', 'Kick returns'], ['kryd', 'KR Yds'], ['krtd', 'KR TD'], ['pr', 'PR', 'Punt returns'], ['pryd', 'PR Yds'], ['prtd', 'PR TD'],
];
export const REAL_COLS: StatCol[] = [
  ['team', 'Team'], ['g', 'G', 'Games'], ['completions', 'Cmp'], ['attempts', 'Att'], ['passing_yards', 'Pass Yds'], ['passing_tds', 'Pass TD'], ['passing_interceptions', 'Int'], ['sacks_suffered', 'Sacked'],
  ['carries', 'Car'], ['rushing_yards', 'Rush Yds'], ['rushing_tds', 'Rush TD'], ['targets', 'Tgt'], ['receptions', 'Rec'], ['receiving_yards', 'Rec Yds'], ['receiving_tds', 'Rec TD'],
  ['def_tackles_solo', 'Solo Tkl'], ['def_tackle_assists', 'Ast'], ['def_tackles_for_loss', 'TFL'], ['def_sacks', 'Sacks'], ['def_qb_hits', 'QB Hits'], ['def_interceptions', 'Int'], ['def_pass_defended', 'PD'], ['def_fumbles_forced', 'FF'],
  ['fg_made', 'FGM'], ['fg_att', 'FGA'], ['pat_made', 'XPM'], ['pat_att', 'XPA'], ['pt_att', 'Punts'], ['pt_yards', 'Punt Yds'],
];
const fmtStat = (v: number | string | undefined) => (v == null ? '' : typeof v === 'string' ? v : Number.isInteger(v) ? String(v) : v.toFixed(1));

/** A plain stat table that only shows the columns in which at least one row has something. */
export function StatTable({ rows, cols, first, empty }: { rows: { label: ComponentChildren; line: Record<string, number | string>; onClick?: () => void }[]; cols: StatCol[]; first: string; empty: string }) {
  const used = cols.filter(([k]) => rows.some(r => r.line[k] != null && r.line[k] !== 0 && r.line[k] !== ''));
  if (!rows.length || !used.length) return <div class="dim" style={{ padding: '8px' }}>{empty}</div>;
  return (
    <div class="scroll-x"><table class="t plain">
      <thead><tr><th>{first}</th>{used.map(([, l, t]) => <th class="r" title={t}>{l}</th>)}</tr></thead>
      <tbody>{rows.map(r => <tr style={r.onClick ? { cursor: 'pointer' } : undefined} onClick={r.onClick}><td>{r.label}</td>{used.map(([k]) => <td class="r">{fmtStat(r.line[k])}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

/** One headline number for a player's season, chosen by position. */
export function keyStat(p: Player, season: number): string {
  const st: SeasonStatLine | undefined = p.stats[String(season)]; if (!st || !st.g) return '';
  const n = (k: string) => st[k] ?? 0;
  switch (p.pos) {
    case 'QB': return `${n('pyd')} yds, ${n('ptd')} TD, ${n('int')} INT`;
    case 'RB': case 'FB': return `${n('ryd')} rush yds, ${n('rtd') + n('rectd')} TD`;
    case 'WR': case 'TE': return `${n('rec')} rec, ${n('recyd')} yds, ${n('rectd')} TD`;
    case 'OT': case 'OG': case 'C': return `${n('gs')} starts, ${n('sacksAllowed')} sacks allowed`;
    case 'EDGE': case 'DT': return `${n('tkl')} tkl, ${n('sacks')} sacks`;
    case 'LB': return `${n('tkl')} tkl, ${n('sacks')} sacks, ${n('ints')} INT`;
    case 'CB': case 'S': return `${n('tkl')} tkl, ${n('ints')} INT, ${n('pd')} PD`;
    case 'K': return `${n('fgm')}/${n('fga')} FG`;
    case 'P': return n('punts') ? `${(n('puntyd') / n('punts')).toFixed(1)} avg on ${n('punts')} punts` : '';
    default: return `${n('g')} games`;
  }
}

/** Confirmation dialog for a release, with the cap effect and the post-June 1 choice. */
export function ReleaseModal({ pid, onClose, onDone }: { pid: string; onClose: () => void; onDone?: () => void }) {
  const s = useGame(); const p = s.players[pid]; const [busy, setBusy] = useState(false);
  if (!p || !p.team) return null;
  const ps = p.status === 'PS';
  const imp = releaseImpact(s, pid);
  const canDesignate = !ps && imp.ok && s.settings.fullCapRules && !afterJune1(s) && imp.designationsLeft > 0;
  const j1 = canDesignate ? releaseImpact(s, pid, { postJune1: true }) : null;
  const useful = j1 && j1.deadNext > 0.0005;
  const doIt = (postJune1: boolean) => {
    if (busy) return; setBusy(true);
    const r = act(st => releasePlayer(st, pid, { postJune1 }));
    if (report(r, `${p.name} has been released.`)) { onClose(); onDone?.(); } else setBusy(false);
  };
  const vested = p.exp >= 4 || ps;
  return (
    <Modal title={`Release ${p.pos} ${p.name}?`} onClose={onClose}>
      <p style={{ marginTop: 0 }}>{vested ? 'He becomes a free agent at once.' : 'He has fewer than four seasons, so he goes on waivers for a day before he becomes a free agent.'}</p>
      {ps || !imp.ok ? <p class="muted">{ps ? 'Practice squad contracts carry no dead money.' : imp.reason ?? 'No cap effect.'}</p> : (
        <div class="scroll-x"><table class="t plain">
          <thead><tr><th>Cap effect</th><th class="r">Release</th>{useful && <th class="r">Post-June 1 designation</th>}</tr></thead>
          <tbody>
            <tr><td>Cap hit this year if he stays</td><td class="r"><Money v={imp.capHitBefore} d={2} /></td>{useful && <td class="r"><Money v={j1!.capHitBefore} d={2} /></td>}</tr>
            <tr><td>Dead money this year ({imp.year})</td><td class="r"><Money v={imp.deadNow} d={2} /></td>{useful && <td class="r"><Money v={j1!.deadNow} d={2} /></td>}</tr>
            <tr><td>Dead money next year ({imp.year + 1})</td><td class="r"><Money v={imp.deadNext} d={2} /></td>{useful && <td class="r"><Money v={j1!.deadNext} d={2} /></td>}</tr>
            <tr><td>Cap space gained this year</td><td class="r"><Money v={imp.savingsNow} d={2} sign /></td>{useful && <td class="r"><Money v={j1!.savingsNow} d={2} sign /></td>}</tr>
            <tr><td>Cap space gained next year</td><td class="r"><Money v={imp.savingsNext} d={2} sign /></td>{useful && <td class="r"><Money v={j1!.savingsNext} d={2} sign /></td>}</tr>
            <tr><td>Salary no longer owed</td><td class="r"><Money v={imp.cashSaved} d={2} /></td>{useful && <td class="r"><Money v={j1!.cashSaved} d={2} /></td>}</tr>
          </tbody>
        </table></div>
      )}
      {canDesignate && <p class="small muted">Post-June 1 designations left this year: {imp.designationsLeft}. A designation pushes the later bonus money to next year's cap.{!useful ? ' It would change nothing for this contract.' : ''}</p>}
      <div class="row" style={{ marginTop: '10px' }}>
        <button id="release-confirm" class="btn danger" disabled={busy} onClick={() => doIt(false)}>Release</button>
        {useful && <button id="release-june1" class="btn danger" disabled={busy} onClick={() => doIt(true)}>Release with post-June 1 designation</button>}
        <button id="release-cancel" class="btn" onClick={onClose}>Keep him</button>
        <span class="muted small">Player: <PlayerLink id={pid} /></span>
      </div>
    </Modal>
  );
}
