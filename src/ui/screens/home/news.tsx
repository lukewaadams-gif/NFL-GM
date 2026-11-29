// League News feed and the league transactions log.
import { useMemo, useState } from 'preact/hooks';
import { useGame } from '../../store';
import { Panel, Table, Pill, PlayerLink, TeamLink, Select, type Col } from '../../kit';
import { fmtDate } from '../../../engine/util';
import type { GameState, NewsItem, Transaction } from '../../../engine/types';
import { Chip, ver } from './util';

const TAGS: [string, string, string[]][] = [['game', 'Games', ['game']], ['trades', 'Trades', ['trade', 'trades']], ['contract', 'Contracts', ['contract']], ['coaching', 'Coaching', ['coaching']], ['injury', 'Injuries', ['injury']], ['rumor', 'Rumours', ['rumor']], ['awards', 'Awards', ['awards']], ['draft', 'Draft', ['draft']], ['playoffs', 'Playoffs', ['playoffs']], ['rankings', 'Rankings', ['rankings']]];
const TAG_LABEL: Record<string, string> = { game: 'Game', trade: 'Trade', trades: 'Trade', contract: 'Contract', coaching: 'Coaching', injury: 'Injury', rumor: 'Rumour', awards: 'Awards', draft: 'Draft', playoffs: 'Playoffs', rankings: 'Rankings', discipline: 'Discipline', 'front-office': 'Front office' };
const teamOptions = (s: GameState) => [{ value: 'ALL', label: 'All clubs' }, ...Object.values(s.teams).sort((a, b) => a.name.localeCompare(b.name)).map(t => ({ value: t.id, label: t.name }))];

function Item({ n, part, children }: { n: NewsItem; part?: boolean; children?: any }) {
  const s = useGame();
  const teams = [...new Set([n.team, ...(n.tags ?? []).filter(t => s.teams[t])].filter(Boolean) as string[])];
  return (
    <div class={`home-news ${part ? 'part' : ''}`} id={`news-${n.id}`}>
      <div class="row tight"><span class="hl grow">{n.headline}</span>{(n.tags ?? []).filter(t => TAG_LABEL[t]).map(t => <Pill kind={t === 'rumor' ? 'warn' : undefined}>{TAG_LABEL[t]}</Pill>)}</div>
      <div class="dim small">{fmtDate(n.date)}{teams.map(t => <> · <TeamLink id={t} full /></>)}</div>
      {n.body && <div class="pre muted" style={{ marginTop: '4px' }}>{n.body}</div>}
      {children}
    </div>
  );
}

export function News({ item }: { item?: string | number }) {
  const s = useGame();
  const [tag, setTag] = useState('all'); const [team, setTeam] = useState('ALL'); const [group, setGroup] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({}); const [limit, setLimit] = useState(60);
  const feed = useMemo(() => {
    const want = TAGS.find(t => t[0] === tag)?.[2];
    const list = s.news.filter(n => (!want || (n.tags ?? []).some(t => want.includes(t))) && (team === 'ALL' || n.team === team || (n.tags ?? []).includes(team)))
      .map((n, i) => ({ n, i })).sort((a, b) => b.n.date.localeCompare(a.n.date) || a.i - b.i).map(x => x.n);
    if (!group) return list.map(n => ({ n, rest: [] as NewsItem[] }));
    const seen = new Map<string, { n: NewsItem; rest: NewsItem[] }>(); const out: { n: NewsItem; rest: NewsItem[] }[] = [];
    for (const n of list) {
      const g = n.storyline ? seen.get(n.storyline) : undefined;
      if (g) g.rest.push(n); else { const e = { n, rest: [] as NewsItem[] }; out.push(e); if (n.storyline) seen.set(n.storyline, e); }
    }
    return out;
  }, [tag, team, group, ver()]);
  const focus = item != null ? String(item) : null;
  const ordered = focus ? [...feed.filter(f => f.n.id === focus || f.rest.some(r => r.id === focus)), ...feed.filter(f => !(f.n.id === focus || f.rest.some(r => r.id === focus)))] : feed;
  return (
    <div class="stack">
      <Panel>
        <div class="row tight">
          <Chip id="news-tag-all" on={tag === 'all'} onClick={() => setTag('all')}>All</Chip>
          {TAGS.map(([k, label]) => <Chip id={`news-tag-${k}`} on={tag === k} onClick={() => setTag(k)}>{label}</Chip>)}
          <span class="grow" />
          <Chip id="news-group-storylines" on={group} onClick={() => setGroup(v => !v)}>Group storylines</Chip>
          <label for="news-team" class="muted small">Club</label><Select id="news-team" value={team} options={teamOptions(s)} onChange={setTeam} />
        </div>
      </Panel>
      <Panel title="League News" flush right={<span class="muted small">{feed.length} {group ? 'stories' : 'items'}</span>}>
        {ordered.slice(0, limit).map(({ n, rest }) => {
          const key = n.storyline ?? n.id; const isOpen = open[key] ?? (!!focus && rest.some(r => r.id === focus));
          return (
            <div key={n.id}>
              <Item n={n}>
                {rest.length > 0 && <div style={{ marginTop: '5px' }}><button class="btn sm" id={`news-story-${n.id}`} onClick={() => setOpen(o => ({ ...o, [key]: !isOpen }))}>{isOpen ? 'Hide' : 'Show'} {rest.length} earlier {rest.length === 1 ? 'item' : 'items'} in this storyline</button></div>}
              </Item>
              {isOpen && rest.map(r => <Item n={r} part key={r.id} />)}
            </div>
          );
        })}
        {!feed.length && <div class="dim" style={{ padding: '12px' }}>No news matches these filters. Choose "All" or another club.</div>}
        {feed.length > limit && <div class="row" style={{ padding: '8px 10px' }}><button class="btn sm" id="news-more" onClick={() => setLimit(l => l + 60)}>Show more ({feed.length - limit} more)</button></div>}
      </Panel>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = { trade: 'Trade', release: 'Release', sign: 'Signing', 'fa-sign': 'Free agent signing', extension: 'Extension', draft: 'Draft pick', udfa: 'Undrafted signing', ir: 'Injured reserve', activate: 'Activation', claim: 'Waiver claim', coach: 'Coaching', staff: 'Staff', promote: 'Promotion', ps: 'Practice squad', restructure: 'Restructure', tag: 'Tag', tender: 'Tender', option: 'Option', suspension: 'Suspension', retire: 'Retirement' };
export const txKindLabel = (k: string) => KIND_LABEL[k] ?? k.charAt(0).toUpperCase() + k.slice(1).replace(/[-_]/g, ' ');

export function LeagueTx() {
  const s = useGame();
  const [team, setTeam] = useState('ALL'); const [kind, setKind] = useState('ALL');
  const { rows, kinds } = useMemo(() => {
    const kinds = [...new Set(s.transactions.map(t => t.kind))].sort((a, b) => txKindLabel(a).localeCompare(txKindLabel(b)));
    let list = s.transactions.filter(t => (team === 'ALL' || t.team === team) && (kind === 'ALL' || t.kind === kind));
    // a trade is logged once for each club; show it once when no club is selected
    if (team === 'ALL') { const seen = new Set<string>(); list = list.filter(t => { if (t.kind !== 'trade') return true; const k = `${t.date}|${t.text}`; if (seen.has(k)) return false; seen.add(k); return true; }); }
    const rows = list.map((t, i) => ({ t, i })).sort((a, b) => b.t.date.localeCompare(a.t.date) || a.i - b.i).map(x => x.t);
    return { rows, kinds };
  }, [team, kind, ver()]);
  const cols: Col<Transaction>[] = [
    { key: 'date', label: 'Date', sort: t => t.date, render: t => fmtDate(t.date, false) },
    { key: 'team', label: 'Club', sort: t => t.team ?? '', render: t => (t.team ? <TeamLink id={t.team} /> : <span class="dim">League</span>) },
    { key: 'kind', label: 'Type', sort: t => txKindLabel(t.kind), render: t => <Pill>{txKindLabel(t.kind)}</Pill> },
    { key: 'text', label: 'Transaction', render: t => <span style={{ whiteSpace: 'normal' }}>{t.text}</span> },
    { key: 'pids', label: 'Players', render: t => <span style={{ whiteSpace: 'normal' }}>{(t.pids ?? []).filter(id => s.players[id] || s.prospects[id]).map((id, i) => <>{i > 0 ? ', ' : ''}<PlayerLink id={id} short /></>)}</span> },
  ];
  return (
    <div class="stack">
      <Panel>
        <div class="row">
          <label for="leaguetx-team" class="muted">Club</label><Select id="leaguetx-team" value={team} options={teamOptions(s)} onChange={setTeam} />
          <label for="leaguetx-kind" class="muted">Type</label><Select id="leaguetx-kind" value={kind} options={[{ value: 'ALL', label: 'All types' }, ...kinds.map(k => ({ value: k, label: txKindLabel(k) }))]} onChange={setKind} />
          <button class="btn sm" id="leaguetx-mine" onClick={() => setTeam(s.userTeam)}>Show my club</button>
          <span class="grow" /><span class="muted small">{rows.length} transactions</span>
        </div>
      </Panel>
      <Panel title="League Transactions" flush>
        <Table rows={rows} cols={cols} max={150} empty="No transactions match these filters." key={`${team}|${kind}`} />
      </Panel>
    </div>
  );
}
