import { useEffect, useState } from 'preact/hooks';
import { store, setGame, loadGame, hasSave, importSave, notify } from './store';
import { newGame } from '../engine/init';
import type { DataPack } from '../engine/types';

const DIVS = ['East', 'North', 'South', 'West'];
/** Start screen: continue a save or set up a new career. */
export function Start({ pack }: { pack: DataPack }) {
  const [team, setTeam] = useState<string>('');
  const [name, setName] = useState('');
  const [bg, setBg] = useState('Scouting');
  const [role, setRole] = useState<'GM' | 'OWNER_GM'>('GM');
  const [fire, setFire] = useState(true), [hidden, setHidden] = useState(true), [fullCap, setFullCap] = useState(true);
  const [saved, setSaved] = useState(false), [err, setErr] = useState('');
  useEffect(() => { void hasSave().then(setSaved); }, []);
  const t = pack.teams.find(x => x.id === team);
  const start = () => {
    if (!team) { setErr('Choose a team.'); return; } if (!name.trim()) { setErr('Enter a name for your general manager.'); return; }
    const g = newGame(pack, { userTeam: team, gmName: name.trim(), background: bg, role, canBeFired: fire, ratingsHidden: hidden, fullCapRules: fullCap, seed: Math.floor(Math.random() * 2 ** 31) });
    setGame(g);
  };
  return (
    <div class="main" style={{ maxWidth: '1100px', margin: '0 auto', width: '100%' }}>
      <div style={{ padding: '18px 0 10px' }}>
        <h1 style={{ fontSize: '54px', lineHeight: 1 }}>NFL GM</h1>
        <div class="muted" style={{ maxWidth: '65ch', marginTop: '6px' }}>Run a real front office: the cap, contracts, trades, scouting, the draft and your staff. This prototype covers the 2026 season and the 2027 offseason. Ratings are estimates derived from public data.</div>
        <div class="dim small" style={{ marginTop: '6px' }}>An unofficial, non-commercial fan project. Not affiliated with or endorsed by the NFL, its clubs or its players.</div>
      </div>
      {saved && <div class="panel" style={{ marginBottom: '12px' }}><div class="pb row"><span class="grow">A saved career was found in this browser.</span><button class="btn primary" onClick={() => { store.busy = 'Loading'; notify(); void loadGame().then(ok => { store.busy = null; notify(); if (!ok) setErr('The save could not be loaded.'); }); }}>Continue career</button></div></div>}
      <div class="grid cols-3">
        <section class="panel col-span-2"><div class="ph"><h3>1. Choose your club</h3></div><div class="pb">
          {['AFC', 'NFC'].map(conf => <div class="grid cols-4" style={{ marginBottom: '10px' }}>{DIVS.map(div => <div><div class="dim small" style={{ textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '3px' }}>{conf} {div}</div>
            <div class="stack" style={{ gap: '4px' }}>{pack.teams.filter(x => x.conf === conf && x.div === div).map(x => <button class="btn" style={{ textAlign: 'left', borderColor: team === x.id ? '#fff' : undefined, borderLeft: `6px solid ${x.colors[0]}`, whiteSpace: 'normal' }} onClick={() => setTeam(x.id)}>{x.name}</button>)}</div></div>)}</div>)}
        </div></section>
        <section class="panel"><div class="ph"><h3>2. Your career</h3></div><div class="pb stack">
          <div><label for="gm-name" class="muted small">General manager name</label><br /><input id="gm-name" type="text" value={name} style={{ width: '100%' }} onInput={e => setName((e.target as HTMLInputElement).value)} /></div>
          <div><label for="gm-bg" class="muted small">Background</label><br /><select id="gm-bg" value={bg} style={{ width: '100%' }} onChange={e => setBg((e.target as HTMLSelectElement).value)}>{['Scouting', 'Salary cap and contracts', 'Analytics', 'Former player', 'Coaching'].map(x => <option>{x}</option>)}</select></div>
          <div><label for="gm-role" class="muted small">Role</label><br /><select id="gm-role" value={role} style={{ width: '100%' }} onChange={e => setRole((e.target as HTMLSelectElement).value as any)}><option value="GM">General Manager</option><option value="OWNER_GM">Owner and General Manager</option></select>
            <div class="dim small" style={{ marginTop: '3px' }}>{role === 'GM' ? 'You answer to the owner, who sets goals and a budget.' : 'You set ticket prices and budgets yourself and cannot be fired.'}</div></div>
          <label class="row"><input id="opt-fire" type="checkbox" checked={fire && role === 'GM'} disabled={role !== 'GM'} onChange={e => setFire((e.target as HTMLInputElement).checked)} /> The owner can fire me</label>
          <label class="row"><input id="opt-hidden" type="checkbox" checked={hidden} onChange={e => setHidden((e.target as HTMLInputElement).checked)} /> Show scout estimates, not true ratings</label>
          <label class="row"><input id="opt-cap" type="checkbox" checked={fullCap} onChange={e => setFullCap((e.target as HTMLInputElement).checked)} /> Full salary-cap rules</label>
          <div class="dim small">All three can be changed later under Manager Options.</div>
          {t && <div class="speech"><b>{t.name}</b>{'\n'}Owner: {t.owner.name}{'\n'}Real general manager: {t.gm.name}</div>}
          {err && <div class="bad">{err}</div>}
          <button class="btn primary" style={{ padding: '9px' }} onClick={start}>Start career</button>
          <div><label for="save-file" class="muted small">Or load a downloaded save file</label><br /><input id="save-file" type="file" accept="application/json,.json" onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void importSave(f).then(ok => { if (!ok) setErr('That file is not a valid save.'); }); }} /></div>
        </div></section>
      </div>
    </div>
  );
}
