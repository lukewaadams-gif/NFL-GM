import { useGame, act, go } from '../store';
import { Panel } from '../kit';
import { jobOffers, generateGoals } from '../../engine/owner';
import { recordStr } from '../../engine/standings';
import { msg } from '../../engine/inbox';
import { autoAllocate, autoBoard } from '../../engine/scouting';

/** Shown after the owner fires the GM: pick a new club from the ones that would hire you. */
export function Fired() {
  const s = useGame();
  if (!s.gmProfile.fired) return <Panel title="Job status">You are employed by the {s.teams[s.userTeam].name}.</Panel>;
  const offers = jobOffers(s);
  const take = (id: string) => act(st => {
    st.userTeam = id; st.gmProfile.fired = false; st.gmProfile.hired = st.season; st.flags.hcRelation = 70;
    st.teams[id].goals = generateGoals(st, id); st.scouting = { effort: {}, pool: 0, watch: [], visits: [], board: [], dnd: [], views: {} }; autoAllocate(st); autoBoard(st);
    msg(st, 'owner', st.teams[id].owner.name, `Welcome to ${st.teams[id].city}`, `You are the new general manager of the ${st.teams[id].name}.`, { screen: 'owner' }, true);
    go('home');
  });
  return (
    <Panel title="You have been fired">
      <p>{s.teams[s.userTeam].owner.name} has dismissed you. Your reputation is {s.gmProfile.reputation}/99. These clubs would hire you:</p>
      <div class="row">{offers.map(id => <button class="btn" onClick={() => take(id)}>{s.teams[id].name} ({recordStr(s.teams[id].record)})</button>)}</div>
    </Panel>
  );
}
