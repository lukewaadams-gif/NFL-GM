import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './ui/styles.css';
import { App } from './ui/app';
import { Start } from './ui/start';
import { store, useGame } from './ui/store';
import { assemblePack } from './engine/init';
import type { DataPack } from './engine/types';
import { newGame } from './engine/init';
import { setGame, go } from './ui/store';
import { advanceDay } from './engine/season';

const font = document.createElement('link'); font.rel = 'stylesheet';
font.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap';
document.head.appendChild(font);

async function loadPack(): Promise<DataPack> {
  const get = (f: string) => fetch(`data/${f}`).then(r => { if (!r.ok) throw new Error(`Could not load ${f}`); return r.json(); });
  const [core, coaches, prospects] = await Promise.all([get('pack_core.json'), get('coaches.json'), get('prospects_raw.json')]);
  return assemblePack(core, coaches, prospects);
}
/** Development shortcut: ?team=CHI&screen=roster&simto=2026-10-01&id=... starts a career and opens a screen directly. */
function devStart(p: DataPack) {
  const q = new URLSearchParams(location.search); const team = q.get('team'); if (!team) return;
  const g = newGame(p, { userTeam: team, gmName: q.get('gm') ?? 'Test GM', seed: Number(q.get('seed') ?? 11), ratingsHidden: q.get('truth') ? false : true, role: q.get('role') === 'owner' ? 'OWNER_GM' : 'GM' });
  setGame(g);
  const until = q.get('simto');
  if (until) { for (const k in g.settings.auto) (g.settings.auto as any)[k] = 'staff'; const stops = g.settings.simStops; g.settings.simStops = { trades: false, injuries: false, deadlines: false, people: false }; let n = 0; while (g.date < until && g.phase !== 'DONE' && n++ < 500) { if (g.draft && !g.draft.done && q.get('stopdraft')) break; advanceDay(g); } g.settings.simStops = stops; g.stop = null; if (q.get('manual')) for (const k in g.settings.auto) (g.settings.auto as any)[k] = 'you'; }
  const params: Record<string, string> = {}; for (const [k, v] of q) if (!['team', 'gm', 'seed', 'simto', 'screen', 'truth', 'stopdraft', 'manual', 'role'].includes(k)) params[k] = v;
  if (q.get('screen')) go(q.get('screen')!, params);
}
function Root() {
  useGame();
  const [pack, setPack] = useState<DataPack | null>(store.pack); const [err, setErr] = useState('');
  useEffect(() => { if (!pack) loadPack().then(p => { store.pack = p; setPack(p); devStart(p); }).catch(e => setErr(String(e.message ?? e))); }, []);
  if (store.game) return <App />;
  if (err) return <div class="main"><div class="panel"><div class="pb bad">{err}. The data files must sit in a folder named data next to this page.</div></div></div>;
  if (!pack) return <div class="main"><div class="panel"><div class="pb">Loading rosters, contracts and the draft class…</div></div></div>;
  return <><Start pack={pack} />{store.busy && <div class="toast">{store.busy}…</div>}</>;
}
render(<Root />, document.getElementById('app')!);
