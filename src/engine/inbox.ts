import type { GameState, Message, MessageKind, NewsItem, Transaction } from './types';
import { nextId } from './rng';

/** Add an inbox message for the user. Messages are notices that link out to the screen where the user acts. */
export function msg(s: GameState, kind: MessageKind, from: string, subject: string, body: string, link?: Message['link'], important = false): Message {
  const m: Message = { id: nextId(s, 'm'), date: s.date, kind, from, subject, body, read: false, important, link };
  s.inbox.unshift(m);
  if (s.inbox.length > 600) s.inbox.length = 600;
  return m;
}
export function news(s: GameState, headline: string, body: string, team?: string, tags: string[] = [], storyline?: string): NewsItem {
  const n: NewsItem = { id: nextId(s, 'n'), date: s.date, headline, body, team, tags, storyline };
  s.news.unshift(n);
  if (s.news.length > 1500) s.news.length = 1500;
  return n;
}
export function tx(s: GameState, team: string | null, kind: string, text: string, pids: string[] = []): Transaction {
  const t: Transaction = { date: s.date, team, kind, text, pids };
  s.transactions.unshift(t);
  if (s.transactions.length > 4000) s.transactions.length = 4000;
  return t;
}
/** Ask a running multi-day simulation to stop, if the user has that stop category switched on. */
export function requestStop(s: GameState, category: keyof GameState['settings']['simStops'], reason: string, link?: Message['link']) {
  if (s.settings.simStops[category] && !s.stop) s.stop = { reason, link };
}
export const teamName = (s: GameState, id: string | null | undefined) => (id && s.teams[id] ? s.teams[id].name : 'Free Agent');
export const pName = (s: GameState, pid: string) => s.players[pid]?.name ?? s.prospects[pid]?.name ?? 'Unknown';
