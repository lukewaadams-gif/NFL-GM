import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './ui/styles.css';
import { App } from './ui/app';
import { Start } from './ui/start';
import { store, useGame } from './ui/store';
import { assemblePack } from './engine/init';
import type { DataPack } from './engine/types';

const font = document.createElement('link'); font.rel = 'stylesheet';
font.href = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap';
document.head.appendChild(font);

async function loadPack(): Promise<DataPack> {
  const get = (f: string) => fetch(`data/${f}`).then(r => { if (!r.ok) throw new Error(`Could not load ${f}`); return r.json(); });
  const [core, coaches, prospects] = await Promise.all([get('pack_core.json'), get('coaches.json'), get('prospects_raw.json')]);
  return assemblePack(core, coaches, prospects);
}
function Root() {
  useGame();
  const [pack, setPack] = useState<DataPack | null>(store.pack); const [err, setErr] = useState('');
  useEffect(() => { if (!pack) loadPack().then(p => { store.pack = p; setPack(p); }).catch(e => setErr(String(e.message ?? e))); }, []);
  if (store.game) return <App />;
  if (err) return <div class="main"><div class="panel"><div class="pb bad">{err}. The data files must sit in a folder named data next to this page.</div></div></div>;
  if (!pack) return <div class="main"><div class="panel"><div class="pb">Loading rosters, contracts and the draft class…</div></div></div>;
  return <><Start pack={pack} />{store.busy && <div class="toast">{store.busy}…</div>}</>;
}
render(<Root />, document.getElementById('app')!);
