// UI-side game store: one mutable GameState, a version counter for re-rendering, navigation history, and saving.
import { useEffect, useState } from 'preact/hooks';
import type { GameState, DataPack } from '../engine/types';
import { installHooks } from '../engine/season';

export interface Route { screen: string; params: Record<string, string | number> }
interface Store { game: GameState | null; pack: DataPack | null; version: number; route: Route; back: Route[]; fwd: Route[]; busy: string | null; toast: string | null }
export const store: Store = { game: null, pack: null, version: 0, route: { screen: 'home', params: {} }, back: [], fwd: [], busy: null, toast: null };
const subs = new Set<() => void>();
export const notify = () => { store.version++; subs.forEach(f => f()); };
/** Re-render the calling component whenever the store changes. Returns the current game (non-null inside game screens). */
export function useGame(): GameState {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set(v => v + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return store.game as GameState;
}
export const G = () => store.game as GameState;
/** Run a mutation against the game, then re-render and schedule an autosave. Returns whatever the mutation returns. */
export function act<T>(fn: (s: GameState) => T): T {
  const r = fn(store.game as GameState); notify(); scheduleSave(); return r;
}
export function toast(text: string) { store.toast = text; notify(); setTimeout(() => { if (store.toast === text) { store.toast = null; notify(); } }, 3500); }

// ---- navigation
export function go(screen: string, params: Record<string, string | number> = {}) {
  const r = store.route; if (r.screen === screen && JSON.stringify(r.params) === JSON.stringify(params)) return;
  store.back.push(r); if (store.back.length > 60) store.back.shift(); store.fwd = []; store.route = { screen, params }; notify();
  try { document.getElementById('main-scroll')?.scrollTo(0, 0); } catch { /* ignore */ }
}
export function goBack() { const r = store.back.pop(); if (!r) return; store.fwd.push(store.route); store.route = r; notify(); }
export function goFwd() { const r = store.fwd.pop(); if (!r) return; store.back.push(store.route); store.route = r; notify(); }
export const goPlayer = (id: string) => go('player', { id });
export const goTeam = (id: string) => go('team', { id });
export const goLink = (link?: { screen: string; params?: Record<string, string | number> }) => { if (link) go(link.screen, link.params ?? {}); };

// ---- saving (IndexedDB; a save is several MB, too large for localStorage)
const DB = 'nfl-gm', STORE = 'saves';
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
export async function saveGame(slot = 'auto'): Promise<boolean> {
  if (!store.game) return false;
  try { const d = await db(); await new Promise<void>((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(JSON.stringify(store.game), slot); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); return true; } catch { return false; }
}
export async function loadGame(slot = 'auto'): Promise<boolean> {
  try {
    const d = await db(); const raw = await new Promise<string | undefined>((res, rej) => { const t = d.transaction(STORE, 'readonly'); const q = t.objectStore(STORE).get(slot); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    if (!raw) return false; setGame(JSON.parse(raw)); return true;
  } catch { return false; }
}
export async function hasSave(slot = 'auto'): Promise<boolean> {
  try { const d = await db(); return await new Promise<boolean>(res => { const q = d.transaction(STORE, 'readonly').objectStore(STORE).getKey(slot); q.onsuccess = () => res(q.result !== undefined); q.onerror = () => res(false); }); } catch { return false; }
}
export function setGame(g: GameState) { store.game = g; installHooks(g); store.route = { screen: 'home', params: {} }; store.back = []; store.fwd = []; notify(); }
let saveTimer: any = null;
export function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { void saveGame('auto'); }, 4000); }
export function exportSave() {
  if (!store.game) return; const blob = new Blob([JSON.stringify(store.game)], { type: 'application/json' }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `nfl-gm-${store.game.userTeam}-${store.game.date}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function importSave(file: File): Promise<boolean> { return file.text().then(t => { try { setGame(JSON.parse(t)); return true; } catch { return false; } }); }
