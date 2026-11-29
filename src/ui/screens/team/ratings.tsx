// Ratings, personality and report panels shared by the player, prospect and contract screens.
import { useState } from 'preact/hooks';
import type { Player, Prospect } from '../../../engine/types';
import { useGame } from '../../store';
import { Panel, Rt, Bar, KV, ATTR_LABEL, PERS_LABEL } from '../../kit';
import { shown, mediaView, ACC_LABEL, shownPersonality, scoutReport } from '../../../engine/scouting';

export function RatingsPanel({ x, idp }: { x: Player | Prospect; idp: string }) {
  const s = useGame(); const [media, setMedia] = useState(false);
  const v = media ? mediaView(s, x) : shown(s, x);
  const pos = s.meta.attrs[x.pos] ?? []; const ath = s.meta.ath;
  const scout = s.staff[s.teams[s.userTeam].scout ?? ''];
  const line = (k: string) => [<span class="muted">{ATTR_LABEL[k] ?? k}</span>, <span class="n"><Rt v={v.attrs[k]} /></span>, <Bar v={v.attrs[k] ?? 0} />];
  return (
    <Panel title="Ratings" right={
      <span class="row tight">
        <button id={`${idp}-view-scout`} class={`btn sm ${!media ? 'primary' : ''}`} onClick={() => setMedia(false)}>Head Scout</button>
        <button id={`${idp}-view-media`} class={`btn sm ${media ? 'primary' : ''}`} onClick={() => setMedia(true)}>Media consensus</button>
      </span>}>
      <div class="small muted" style={{ marginBottom: '6px' }}>
        {media ? 'What the public rankings say. Free, but less accurate than your own scouting.' : s.settings.ratingsHidden ? `Estimate by ${scout?.name ?? 'your scouting staff'}.` : 'True ratings are switched on in the options.'} Scouting accuracy: <b class={v.acc >= 0.72 ? 'good' : v.acc >= 0.56 ? '' : 'warn'}>{ACC_LABEL(v.acc)}</b>
      </div>
      <div class="row" style={{ gap: '18px', marginBottom: '8px' }}>
        <span>Overall <Rt v={v.ovr} /></span><span>In your scheme <Rt v={v.schemeOvr} /></span><span>Potential <Rt v={v.pot} /></span>
      </div>
      <div class="grid cols-2">
        <div><div class="dim small" style={{ marginBottom: '3px' }}>{x.pos} skills (current)</div><div class="team-attr">{pos.map(line)}</div></div>
        <div><div class="dim small" style={{ marginBottom: '3px' }}>Athletic (current)</div><div class="team-attr">{ath.map(line)}</div></div>
      </div>
    </Panel>
  );
}

export function PersonalityPanel({ x }: { x: Player | Prospect }) {
  const s = useGame(); const pers = shownPersonality(s, x) as unknown as Record<string, number>;
  const exact = pers === (x.pers as unknown as Record<string, number>);
  return (
    <Panel title="Personality" right={<span class="small dim">{exact ? 'Known well' : 'A rough read from a distance'}</span>}>
      <div class="team-attr">{Object.keys(PERS_LABEL).map(k => [<span class="muted">{PERS_LABEL[k]}</span>, <span class="n num">{Math.round(pers[k] ?? 50)}</span>, <Bar v={pers[k] ?? 50} max={100} color="var(--info)" />])}</div>
    </Panel>
  );
}

export function ReportPanel({ x }: { x: Player | Prospect }) {
  const s = useGame();
  return <Panel title="Scout's Report"><div class="speech">{scoutReport(s, x)}</div></Panel>;
}
export { KV };
