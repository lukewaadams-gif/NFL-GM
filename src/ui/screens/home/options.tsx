// Manager Options: play mode, who handles each job, and league / simulation settings.
import type { ComponentChildren } from 'preact';
import { useGame, act } from '../../store';
import { Panel, KV, CoachLink } from '../../kit';
import { AUTO_TASKS, type Automation, type AutoTask, type Settings } from '../../../engine/types';

function Toggle({ id, label, on, set, disabled, children }: { id: string; label: string; on: boolean; set: (v: boolean) => void; disabled?: boolean; children?: ComponentChildren }) {
  return (
    <div class={`home-toggle ${disabled ? 'home-lock' : ''}`}>
      <input type="checkbox" id={id} checked={on} disabled={disabled} onChange={e => set((e.target as HTMLInputElement).checked)} />
      <div><label for={id}>{label}</label> <span class={on ? 'good small' : 'dim small'}>{on ? 'On' : 'Off'}</span><div class="muted small">{children}</div></div>
    </div>
  );
}
function Slider({ id, label, value, min, max, step = 5, lo, hi, set, children, show }: { id: string; label: string; value: number; min: number; max: number; step?: number; lo: string; hi: string; set: (v: number) => void; children?: ComponentChildren; show?: string }) {
  return (
    <div class="home-slider">
      <label for={id} class="bold">{label}</label><span class="num right bold">{show ?? value}</span>
      <input type="range" id={id} min={min} max={max} step={step} value={value} onInput={e => set(Number((e.target as HTMLInputElement).value))} /><span />
      <div class="ends dim small"><span>{lo}</span><span>{hi}</span></div><span />
      <div class="muted small">{children}</div><span />
    </div>
  );
}

const SCOUT_TASKS: AutoTask[] = ['scouting', 'draft', 'udfa']; const COACH_TASKS: AutoTask[] = ['depthChart', 'gamePlan'];
const STOPS: [keyof Settings['simStops'], string, string][] = [
  ['trades', 'Trade offers', 'Stop when another club sends you a trade offer or answers one of yours.'],
  ['injuries', 'Injuries', 'Stop when one of your players is hurt and a roster decision may be needed.'],
  ['deadlines', 'Deadlines', 'Stop the day before league deadlines such as the trade deadline, tag deadline and roster cutdown.'],
  ['people', 'People', 'Stop for holdouts, contract answers, staff matters and messages from the owner.'],
];

export function Options() {
  const s = useGame(); const st = s.settings; const t = s.teams[s.userTeam];
  const ownerGm = st.role === 'OWNER_GM';
  const hc = s.coaches[t.hc ?? '']; const scout = s.staff[t.scout ?? ''];
  const hcInsists = !!hc && (hc.ratings.ego ?? 0) >= 80;
  const set = (fn: (x: Settings) => void) => act(g => fn(g.settings));
  const staffName = (k: AutoTask) => (COACH_TASKS.includes(k) ? (hc ? `Head Coach ${hc.name}` : 'Coaching staff (no head coach)') : SCOUT_TASKS.includes(k) ? (scout ? `Head Scout ${scout.name}` : 'Scouting staff (no head scout)') : 'Assistant GM (staff)');
  // why a row cannot be changed, if it cannot
  const lockOf = (task: typeof AUTO_TASKS[number]): 'owner' | 'coach' | null => (task.lockedBy === 'OWNER' && !ownerGm ? 'owner' : task.lockedBy === 'HC' && hcInsists && st.auto[task.key] === 'staff' ? 'coach' : null);
  const setAll = (v: Automation) => act(g => { for (const task of AUTO_TASKS) { if (task.lockedBy === 'OWNER' && !ownerGm) continue; if (task.lockedBy === 'HC' && hcInsists && v === 'you') continue; g.settings.auto[task.key] = v; } });
  const mine = AUTO_TASKS.filter(x => st.auto[x.key] === 'you').length;
  return (
    <div class="grid cols-3">
      <Panel title="Play Mode">
        <KV rows={[
          ['Your role', <><b>{ownerGm ? 'Owner and General Manager' : 'General Manager'}</b><div class="muted small">{ownerGm ? 'You set the budgets and ticket prices yourself and answer to nobody.' : `You answer to ${t.owner.name}, who sets the budgets and ticket prices.`} The role is chosen when the career starts and cannot be changed during it.</div></>],
        ]} />
        <div style={{ marginTop: '6px' }}>
          <Toggle id="opt-cannot-be-fired" label="Cannot be fired" on={ownerGm || !st.canBeFired} disabled={ownerGm} set={v => set(x => { x.canBeFired = !v; })}>
            {ownerGm ? 'An owner cannot be fired, so this is always on.' : 'When on, the owner still grades every season but never dismisses you.'}
          </Toggle>
          <div class="home-toggle">
            <div class="grow">
              <span class="bold">Ratings shown</span>
              <div class="row tight" style={{ margin: '4px 0' }} role="group" aria-label="Ratings shown">
                <button class={`home-chip ${st.ratingsHidden ? 'on' : ''}`} id="opt-ratings-scout" aria-pressed={st.ratingsHidden} onClick={() => set(x => { x.ratingsHidden = true; })}>Scout estimates</button>
                <button class={`home-chip ${!st.ratingsHidden ? 'on' : ''}`} id="opt-ratings-true" aria-pressed={!st.ratingsHidden} onClick={() => set(x => { x.ratingsHidden = false; })}>True ratings</button>
              </div>
              <div class="muted small">{st.ratingsHidden ? 'You see what your scouts believe. Estimates sharpen with scouting effort and a better head scout, and can be wrong.' : 'Every rating and potential is shown exactly. Scouting accuracy no longer matters for what you see.'}</div>
            </div>
          </div>
          <Toggle id="opt-full-cap-rules" label="Full salary cap rules" on={st.fullCapRules} set={v => set(x => { x.fullCapRules = v; })}>
            On: the top-51 rule in the offseason, the veteran salary benefit and in-season counting of every contract. Off: every contract counts all year as salary plus bonus proration.
          </Toggle>
          <Toggle id="opt-draft-clock" label="Draft clock" on={st.draftClock} set={v => set(x => { x.draftClock = v; })}>
            On: your picks are timed and the draft moves on if the clock runs out. Off: the draft waits for you on every one of your picks.
          </Toggle>
        </div>
      </Panel>

      <Panel title="Team Control Settings" flush right={<><span class="muted small">{mine} of {AUTO_TASKS.length} handled by you</span><button class="btn sm" id="opt-all-me" onClick={() => setAll('you')}>Set all to me</button><button class="btn sm" id="opt-all-staff" onClick={() => setAll('staff')}>Set all to staff</button></>}>
        <div class="scroll-x"><table class="t plain">
          <thead><tr><th>Responsibility</th><th>Handled by</th></tr></thead>
          <tbody>{AUTO_TASKS.map(task => {
            const lock = lockOf(task); const id = `opt-auto-${task.key}`;
            return (
              <tr key={task.key} class={lock ? 'home-lock' : ''}>
                <td style={{ whiteSpace: 'normal' }}><label for={id}>{task.label}</label>
                  {lock === 'coach' && <div class="warn small">{hc!.name} insists on running this himself and will not hand it over.</div>}
                  {lock === 'owner' && <div class="dim small">{t.owner.name} keeps this decision.</div>}
                </td>
                <td>
                  {lock === 'owner'
                    ? <select id={id} disabled><option>Owner decides</option></select>
                    : (
                      <select id={id} disabled={!!lock} value={st.auto[task.key]} onChange={e => { const v = (e.target as HTMLSelectElement).value as Automation; set(x => { x.auto[task.key] = v; }); }}>
                        <option value="you">{s.gmProfile.name}</option>
                        <option value="staff">{staffName(task.key)}</option>
                      </select>
                    )}
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
        <div class="muted small" style={{ padding: '8px 10px' }}>
          Jobs handled by staff are done for you each day. Head coach: <CoachLink id={t.hc} />{hc ? ` (ego ${hc.ratings.ego ?? '-'})` : ''}. {hcInsists ? 'A head coach with an ego of 80 or more keeps control of the depth chart and the weekly game plan.' : ''}
        </div>
      </Panel>

      <Panel title="League and Simulation">
        <Slider id="opt-trade-frequency" label="Trade frequency" value={st.tradeFrequency} min={0} max={100} lo="Few trades" hi="Many trades" set={v => set(x => { x.tradeFrequency = v; })}>How often other clubs trade with each other and call you with offers.</Slider>
        <Slider id="opt-trade-difficulty" label="Trade difficulty" value={st.tradeDifficulty} min={0} max={100} lo="Generous" hi="Hard bargainers" set={v => set(x => { x.tradeDifficulty = v; })}>How much other clubs demand before they accept one of your offers.</Slider>
        <Slider id="opt-ai-favor" label="What other clubs value" value={st.aiFavor} min={-100} max={100} step={10} show={st.aiFavor === 0 ? 'Even' : st.aiFavor > 0 ? `+${st.aiFavor}` : String(st.aiFavor)} lo="Favour veterans" hi="Favour picks and youth" set={v => set(x => { x.aiFavor = v; })}>
          {st.aiFavor === 0 ? 'Other clubs weigh proven veterans and draft picks evenly.' : st.aiFavor > 0 ? 'Other clubs pay more for draft picks and young players, less for veterans.' : 'Other clubs pay more for proven veterans, less for draft picks and young players.'}
        </Slider>
        <h3 class="muted" style={{ fontSize: '15px', margin: '10px 0 2px' }}>Automatic simulation stops</h3>
        <div class="muted small">A multi-day simulation halts and opens the right screen when one of these happens.</div>
        {STOPS.map(([k, label, text]) => <Toggle key={k} id={`opt-stop-${k}`} label={label} on={st.simStops[k]} set={v => set(x => { x.simStops[k] = v; })}>{text}</Toggle>)}
      </Panel>
    </div>
  );
}
