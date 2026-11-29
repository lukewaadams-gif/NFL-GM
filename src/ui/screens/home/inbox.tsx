// News & Mail: a two-pane mail client. Messages only link out to the screen where the user acts.
import { useEffect, useState } from 'preact/hooks';
import { useGame, act, goLink } from '../../store';
import { Panel, Pill } from '../../kit';
import { fmtDate } from '../../../engine/util';
import type { MessageKind } from '../../../engine/types';
import { Chip, SCREEN_LABEL, shortDate } from './util';

const KINDS: [MessageKind, string][] = [['trade', 'Trade'], ['contract', 'Contract'], ['chemistry', 'Chemistry'], ['injury', 'Injury'], ['owner', 'Owner'], ['staff', 'Staff'], ['scouting', 'Scouting'], ['league', 'League'], ['draft', 'Draft'], ['transaction', 'Transaction'], ['news', 'News']];
const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS);

export function Inbox({ id }: { id?: string | number }) {
  const s = useGame();
  const [kind, setKind] = useState<'all' | MessageKind>('all'); const [unreadOnly, setUnreadOnly] = useState(false);
  const [sel, setSel] = useState<string | null>(id != null ? String(id) : null);
  useEffect(() => { if (id != null) setSel(String(id)); }, [id]);
  const cur = s.inbox.find(m => m.id === sel) ?? null;
  // opening a message marks it read
  useEffect(() => { if (cur && !cur.read) act(() => { cur.read = true; }); }, [cur?.id]);
  const unreadBy: Record<string, number> = {}; let unread = 0;
  for (const m of s.inbox) if (!m.read) { unread++; unreadBy[m.kind] = (unreadBy[m.kind] ?? 0) + 1; }
  const list = s.inbox.filter(m => (kind === 'all' || m.kind === kind) && (!unreadOnly || !m.read || m.id === sel));
  const shown = list.slice(0, 250);
  const markAll = () => act(g => { for (const m of g.inbox) if (kind === 'all' || m.kind === kind) m.read = true; });
  return (
    <div class="stack">
      <Panel>
        <div class="row tight">
          <Chip id="inbox-kind-all" on={kind === 'all'} onClick={() => setKind('all')} n={unread}>All</Chip>
          {KINDS.map(([k, label]) => <Chip id={`inbox-kind-${k}`} on={kind === k} onClick={() => setKind(k)} n={unreadBy[k]}>{label}</Chip>)}
          <span class="grow" />
          <Chip id="inbox-unread-only" on={unreadOnly} onClick={() => setUnreadOnly(v => !v)}>Unread only</Chip>
          <button class="btn sm" id="inbox-mark-all-read" disabled={!list.some(m => !m.read)} onClick={markAll}>{kind === 'all' ? 'Mark all read' : `Mark all ${KIND_LABEL[kind].toLowerCase()} messages read`}</button>
        </div>
      </Panel>
      <div class="home-mail">
        <Panel title="Messages" flush right={<span class="muted small">{list.length} shown · {unread} unread in total</span>}>
          <div class="home-maillist" id="inbox-list">
            {shown.map(m => (
              <button class={`home-mailrow ${m.read ? '' : 'unread'} ${m.id === sel ? 'sel' : ''}`} key={m.id} id={`inbox-msg-${m.id}`} onClick={() => setSel(m.id)}>
                <span class={`home-dot ${m.read ? 'off' : ''}`} title={m.read ? 'Read' : 'Unread'} />
                <span class="dim small num">{shortDate(m.date)}</span>
                <span class="subj">{m.important && <span class="warn">! </span>}{m.subject}</span>
                <span /><span />
                <span class="dim small">{m.from} · {KIND_LABEL[m.kind] ?? m.kind}</span>
              </button>
            ))}
            {!list.length && <div class="dim" style={{ padding: '12px' }}>{unreadOnly ? 'No unread messages here. Switch off "Unread only" to see everything.' : 'No messages of this kind.'}</div>}
            {list.length > shown.length && <div class="dim small" style={{ padding: '8px 10px' }}>Showing the latest {shown.length} of {list.length}. Use the filters to narrow the list.</div>}
          </div>
        </Panel>
        {cur ? (
          <Panel title={cur.subject} right={<>{cur.important && <Pill kind="warn">Important</Pill>}<Pill>{KIND_LABEL[cur.kind] ?? cur.kind}</Pill></>}>
            <div class="muted small" style={{ marginBottom: '8px' }}>From <b>{cur.from}</b> · {fmtDate(cur.date)}</div>
            <div class="speech">{cur.body}</div>
            <div class="row" style={{ marginTop: '10px' }}>
              {cur.link
                ? <button class="btn primary" id="inbox-go" onClick={() => goLink(cur.link)}>Go to {SCREEN_LABEL[cur.link.screen] ?? cur.link.screen}</button>
                : <span class="dim small">This message is for your information; there is nothing to act on.</span>}
            </div>
          </Panel>
        ) : (
          <Panel title="No message selected"><span class="dim">Select a message on the left to read it. Messages never contain decisions: each one links to the screen where you act.</span></Panel>
        )}
      </div>
    </div>
  );
}
