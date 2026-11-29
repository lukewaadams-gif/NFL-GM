import type { GameState, Coach, CoachRole, Staff, StaffRole, Team } from './types';
import { rand, chance, randInt, nextId, hash01 } from './rng';
import { addDays, by, clamp, round, fmtMoney } from './util';
import { coachOverall, staffOverall, makeCoachCandidate, makeStaff, STAFF_LABEL } from './people';
import { assignSchemesAndTendencies } from './init';
import { autoDepth } from './depth';
import { msg, news, tx, requestStop } from './inbox';
import { talentRank } from './owner';
import { SCHEME } from './schemes';

export const COACH_SLOT = { HC: 'hc', OC: 'oc', DC: 'dc', STC: 'stc' } as const;
export const STAFF_SLOT = { SCOUT: 'scout', TRAINER: 'trainer', STRENGTH: 'strength', DOCTOR: 'doctor' } as const;
export const COACH_LABEL: Record<CoachRole, string> = { HC: 'Head Coach', OC: 'Offensive Coordinator', DC: 'Defensive Coordinator', STC: 'Special Teams Coordinator' };

export interface StaffOffer { id: string; personId: string; kind: 'coach' | 'staff'; role: string; team: string; salary: number; years: number; date: string; decide: string; status: 'pending' | 'accepted' | 'rejected' }
const offersOf = (s: GameState): StaffOffer[] => ((s as any).staffOffers ??= []);
export const staffOffers = offersOf;

/** What a coach or staff member asks for. Better and more in-demand people ask for more; they take less from good teams. */
export function coachDemand(s: GameState, c: Coach): { salary: number; years: number } {
  const rep = c.ratings.reputation ?? 55; const ovr = coachOverall(c);
  const base = c.role === 'HC' ? 4 + Math.pow(clamp((rep * 0.6 + ovr * 0.4 - 45) / 50, 0, 1.1), 1.4) * 14 : c.role === 'STC' ? 0.6 + clamp((ovr - 45) / 50, 0, 1) * 1.6 : 1 + Math.pow(clamp((rep * 0.5 + ovr * 0.5 - 45) / 50, 0, 1.1), 1.3) * 4.2;
  return { salary: round(base * (1 + ((c.ratings.ego ?? 55) - 55) / 400), 2), years: c.role === 'HC' ? 4 + (rep > 80 ? 1 : 0) : 2 + (hash01(c.id, 'yrs') > 0.5 ? 1 : 0) };
}
export function staffDemand(st: Staff) { return st.demand ?? { salary: st.contract.salary, years: 2 }; }

export function setCoach(s: GameState, teamId: string, c: Coach, salary: number, years: number) {
  const t = s.teams[teamId]; const slot = COACH_SLOT[c.role];
  const old = s.coaches[t[slot] ?? '']; if (old && old.id !== c.id) { old.team = null; old.contract = { salary: old.contract.salary, years: 0 }; }
  if (c.team && c.team !== teamId) { const from = s.teams[c.team]; for (const k of Object.values(COACH_SLOT)) if (from[k] === c.id) from[k] = null; }
  c.team = teamId; c.contract = { salary, years }; c.since = s.season; c.hotSeat = 0; t[slot] = c.id;
  assignSchemesAndTendencies(s, teamId, {}); autoDepth(s, teamId);
}
export function fireCoach(s: GameState, teamId: string, role: CoachRole, quiet = false) {
  const t = s.teams[teamId]; const c = s.coaches[t[COACH_SLOT[role]] ?? '']; if (!c) return;
  t.finance.season.staffCash += c.contract.salary * Math.max(0, c.contract.years - 1) * 0.5;   // buyout
  c.team = null; c.contract.years = 0; t[COACH_SLOT[role]] = null; c.ratings.reputation = Math.max(25, (c.ratings.reputation ?? 55) - 5);
  tx(s, teamId, 'coach', `${t.nick} fire ${COACH_LABEL[role].toLowerCase()} ${c.name}`);
  if (!quiet && (role === 'HC' || teamId === s.userTeam)) news(s, `${t.nick} fire ${role === 'HC' ? 'head coach' : COACH_LABEL[role].toLowerCase()} ${c.name}`, `The ${t.name} have dismissed ${c.name}${c.record ? ` (${c.record.w}-${c.record.l} as a head coach)` : ''}.`, teamId, ['coaching']);
}
export function coachCandidates(s: GameState, role: CoachRole): Coach[] {
  const free = Object.values(s.coaches).filter(c => !c.team && c.role === role);
  // coordinators on other clubs can be interviewed for head-coach jobs
  const poach = role === 'HC' ? Object.values(s.coaches).filter(c => c.team && c.team !== s.userTeam && (c.role === 'OC' || c.role === 'DC') && (c.ratings.reputation ?? 0) >= 66) : [];
  return [...free, ...poach].sort(by(c => coachOverall(c) + (c.ratings.reputation ?? 50) * 0.3));
}
function asHeadCoach(s: GameState, c: Coach): Coach {
  if (c.role === 'HC') return c;
  const off = c.role === 'OC'; const r = c.ratings;
  const hc: Coach = { ...c, id: nextId(s, 'hc'), role: 'HC', team: null, playCaller: off ? 'offense' : 'defense', contract: { salary: 0, years: 0 },
    ratings: { leadership: Math.round(55 + hash01(c.id, 'l') * 25), gameMgmt: Math.round(50 + hash01(c.id, 'g') * 28), offense: off ? r.scheme ?? 70 : 45, defense: off ? 45 : r.scheme ?? 70, development: r.development ?? 60, discipline: Math.round(52 + hash01(c.id, 'd') * 25), ego: r.ego ?? 55, reputation: r.reputation ?? 60 }, record: { w: 0, l: 0, t: 0, pw: 0, pl: 0 } };
  (hc as any).hcSide = off ? 'off' : 'def'; (hc as any).promotedFrom = c.id;
  return hc;
}

/** Make an offer to a coach or support-staff member. He answers in one to three days and may be weighing other clubs. */
export function offerJob(s: GameState, personId: string, salary: number, years: number): { ok: boolean; reason?: string } {
  const c = s.coaches[personId], st = s.staff[personId]; const person = c ?? st; if (!person) return { ok: false, reason: 'Unknown person.' };
  if (person.team === s.userTeam) return { ok: false, reason: 'Already on your staff.' };
  const t = s.teams[s.userTeam];
  if (c && c.role !== 'HC' && s.settings.role !== 'OWNER_GM' && t.hc && s.flags[`proposal_${c.role}`] !== c.id && !s.flags[`vacancyOpen_${c.role}`]) { /* allowed, but the head coach may object */ }
  const list = offersOf(s); for (const o of list) if (o.personId === personId && o.team === s.userTeam && o.status === 'pending') o.status = 'rejected';
  list.push({ id: nextId(s, 'so'), personId, kind: c ? 'coach' : 'staff', role: (c ?? st)!.role, team: s.userTeam, salary: round(salary, 2), years: clamp(Math.round(years), 1, 6), date: s.date, decide: addDays(s.date, randInt(s, 1, 3)), status: 'pending' });
  return { ok: true };
}
function teamAppeal(s: GameState, teamId: string): number { return clamp(1.12 - talentRank(s, teamId) / 100 + (s.teams[teamId].owner.patience - 50) / 500, 0.85, 1.15); }

/** Daily: candidates decide on offers; AI clubs fill their own vacancies. */
export function staffingDaily(s: GameState) {
  for (const o of offersOf(s)) {
    if (o.status !== 'pending' || o.decide > s.date) continue;
    const c = s.coaches[o.personId], st = s.staff[o.personId];
    const dem = c ? coachDemand(s, c) : staffDemand(st!);
    const name = (c ?? st)!.name; const label = c ? COACH_LABEL[c.role] : STAFF_LABEL[st!.role];
    const taken = c ? (c.team && c.role !== 'HC' && o.role === 'HC' ? false : !!c.team && c.team !== o.team && o.role === c.role) : !!st!.team;
    const need = dem.salary / teamAppeal(s, o.team) * (o.years >= dem.years ? 1 : 1.08);
    const rival = c && c.role === 'HC' ? Object.values(s.teams).some(t => t.id !== o.team && !t.hc && chance(s, 0.25)) : false;
    if (taken) { o.status = 'rejected'; msg(s, 'staff', name, `${name} is no longer available`, `${name} has taken another job.`, { screen: 'personnel' }); continue; }
    if (o.salary >= need * (rival ? 1.08 : 0.98)) {
      o.status = 'accepted';
      if (c) { const hire = o.role === 'HC' ? asHeadCoach(s, c) : c; if (hire !== c) { s.coaches[hire.id] = hire; const from = c.team ? s.teams[c.team] : undefined; if (from) { from[COACH_SLOT[c.role]] = null; c.team = null; } delete s.coaches[c.id]; }
        setCoach(s, o.team, hire, o.salary, o.years); news(s, `${s.teams[o.team].nick} hire ${name} as ${label.toLowerCase()}`, `${name} has agreed to a ${o.years}-year contract to become ${label.toLowerCase()} of the ${s.teams[o.team].name}.`, o.team, ['coaching']);
        if (hire.role === 'HC') proposeCoordinators(s, o.team); }
      else { const t = s.teams[o.team]; const old = s.staff[t[STAFF_SLOT[st!.role]] ?? '']; if (old) { old.team = null; old.contract.years = 0; } st!.team = o.team; st!.contract = { salary: o.salary, years: o.years }; t[STAFF_SLOT[st!.role]] = st!.id; }
      msg(s, 'staff', name, `${name} accepts`, `${name} has accepted your offer to become ${label.toLowerCase()}: ${o.years} year${o.years > 1 ? 's' : ''} at ${fmtMoney(o.salary, 2)} per year.`, { screen: 'personnel' }, true);
      requestStop(s, 'people', `${name} accepted your offer`, { screen: 'personnel' });
    } else {
      o.status = 'rejected';
      msg(s, 'staff', name, `${name} declines`, rival ? `${name} has another club interested and wants more than you offered. He is looking for about ${fmtMoney(need * 1.08, 2)} per year.` : `${name} turned down the offer. He is looking for about ${fmtMoney(need, 2)} per year over ${dem.years} years.`, { screen: 'personnel' });
    }
  }
  const all = offersOf(s); if (all.length > 60) all.splice(0, all.length - 60);
  // AI vacancies
  for (const t of Object.values(s.teams)) {
    if (t.id === s.userTeam) continue;
    if (!t.hc && chance(s, 0.14)) aiHire(s, t, 'HC');
    for (const role of ['OC', 'DC', 'STC'] as CoachRole[]) if (!t[COACH_SLOT[role]] && t.hc && chance(s, 0.3)) aiHire(s, t, role);
    for (const r of ['SCOUT', 'TRAINER', 'STRENGTH', 'DOCTOR'] as StaffRole[]) if (!t[STAFF_SLOT[r]]) { const st = Object.values(s.staff).filter(x => !x.team && x.role === r).sort(by(x => staffOverall(x) + rand(s) * 15))[0] ?? makeStaff(s, r); s.staff[st.id] = st; st.team = t.id; st.contract = { salary: staffDemand(st).salary, years: 2 }; t[STAFF_SLOT[r]] = st.id; }
  }
  // the user's vacancies when hiring is delegated
  const u = s.teams[s.userTeam];
  if (!u.hc && s.settings.auto.coachHiring === 'staff') aiHire(s, u, 'HC');
  if (u.hc) for (const role of ['OC', 'DC', 'STC'] as CoachRole[]) if (!u[COACH_SLOT[role]] && !s.flags[`proposal_${role}`]) proposeCoordinators(s, u.id);
  if (s.settings.auto.staffHiring === 'staff') for (const r of ['SCOUT', 'TRAINER', 'STRENGTH', 'DOCTOR'] as StaffRole[]) if (!u[STAFF_SLOT[r]]) { const st = Object.values(s.staff).filter(x => !x.team && x.role === r).sort(by(x => staffOverall(x) / Math.max(0.2, staffDemand(x).salary)))[0]; if (st) { st.team = u.id; st.contract = { ...staffDemand(st) }; u[STAFF_SLOT[r]] = st.id; } }
}
function aiHire(s: GameState, t: Team, role: CoachRole) {
  const hcSide = (s.coaches[t.hc ?? ''] as any)?.hcSide;
  let pool = (role === 'HC' ? [...Object.values(s.coaches).filter(c => !c.team && c.role === 'HC'), ...Object.values(s.coaches).filter(c => c.team && c.team !== s.userTeam && c.team !== t.id && (c.role === 'OC' || c.role === 'DC') && (c.ratings.reputation ?? 0) >= 70)] : Object.values(s.coaches).filter(c => !c.team && c.role === role));
  if (!pool.length) { const c = makeCoachCandidate(s, role); s.coaches[c.id] = c; pool = [c]; }
  const pickC = pool.sort(by(c => coachOverall(c) * 0.6 + (c.ratings.reputation ?? 50) * 0.4 + rand(s) * 14 + (role !== 'HC' && hcSide && SCHEME[c.scheme]?.side === hcSide ? 0 : 0)))[0];
  const hire = role === 'HC' ? asHeadCoach(s, pickC) : pickC;
  if (hire !== pickC) { s.coaches[hire.id] = hire; const from = pickC.team ? s.teams[pickC.team] : undefined; if (from) from[COACH_SLOT[pickC.role]] = null; delete s.coaches[pickC.id]; }
  const d = coachDemand(s, hire); setCoach(s, t.id, hire, d.salary, d.years);
  if (role === 'HC') { news(s, `${t.nick} hire ${hire.name} as head coach`, `The ${t.name} have hired ${hire.name} as their new head coach.`, t.id, ['coaching']); for (const r of ['OC', 'DC', 'STC'] as CoachRole[]) if (chance(s, 0.5)) fireCoach(s, t.id, r, true); }
  else tx(s, t.id, 'coach', `${t.nick} hire ${hire.name} as ${COACH_LABEL[role].toLowerCase()}`);
}

/** The head coach names the coordinator he wants for each open job. The GM approves or vetoes on the Personnel page. */
export function proposeCoordinators(s: GameState, teamId: string) {
  const t = s.teams[teamId]; const hc = s.coaches[t.hc ?? '']; if (!hc) return;
  for (const role of ['OC', 'DC', 'STC'] as CoachRole[]) {
    if (t[COACH_SLOT[role]]) continue;
    const vetoed = String(s.flags[`vetoed_${role}`] ?? '').split(',');
    const pool = Object.values(s.coaches).filter(c => !c.team && c.role === role && !vetoed.includes(c.id));
    const mentors: string[] = (hc as any).mentors ?? [];
    const choice = pool.sort(by(c => coachOverall(c) + (c.real ? 4 : 0) + (mentors.some(m => ((c as any).mentors ?? []).includes(m)) ? 6 : 0) + hash01(hc.id, c.id) * 10))[0];
    if (!choice) continue;
    if (teamId !== s.userTeam) { const d = coachDemand(s, choice); setCoach(s, teamId, choice, d.salary, d.years); continue; }
    if (s.settings.auto.coachHiring === 'staff') { const d = coachDemand(s, choice); setCoach(s, teamId, choice, d.salary, d.years); msg(s, 'staff', hc.name, `${choice.name} hired as ${COACH_LABEL[role].toLowerCase()}`, `${hc.name} has brought in ${choice.name}.`, { screen: 'personnel' }); continue; }
    s.flags[`proposal_${role}`] = choice.id; const d = coachDemand(s, choice);
    msg(s, 'staff', hc.name, `${hc.name} wants ${choice.name} as ${COACH_LABEL[role].toLowerCase()}`, `"${choice.name} is my choice to run the ${role === 'OC' ? 'offense' : role === 'DC' ? 'defense' : 'special teams'}." He would cost about ${fmtMoney(d.salary, 2)} per year for ${d.years} years.\n\nYou can approve the hire or veto it on the Personnel page. A veto strains your relationship with the head coach.`, { screen: 'personnel' }, true);
    requestStop(s, 'people', `${hc.name} has proposed a coordinator`, { screen: 'personnel' });
  }
}
export function answerProposal(s: GameState, role: CoachRole, approve: boolean) {
  const id = String(s.flags[`proposal_${role}`] ?? ''); const c = s.coaches[id]; const t = s.teams[s.userTeam]; const hc = s.coaches[t.hc ?? ''];
  delete s.flags[`proposal_${role}`];
  if (!c) return;
  if (approve) { const d = coachDemand(s, c); setCoach(s, t.id, c, d.salary, d.years); tx(s, t.id, 'coach', `${t.nick} hire ${c.name} as ${COACH_LABEL[role].toLowerCase()}`); }
  else { s.flags[`vetoed_${role}`] = [String(s.flags[`vetoed_${role}`] ?? ''), id].filter(Boolean).join(','); s.flags.hcRelation = Number(s.flags.hcRelation ?? 70) - 8 - ((hc?.ratings.ego ?? 55) - 50) * 0.2; proposeCoordinators(s, t.id); }
}
export const hcRelation = (s: GameState) => Math.round(clamp(Number(s.flags.hcRelation ?? 70), 0, 100));

/** After the regular season: owners judge their head coaches. Returns clubs that made a change. */
export function coachingCarousel(s: GameState) {
  for (const t of Object.values(s.teams)) {
    const hc = s.coaches[t.hc ?? '']; if (!hc) continue;
    const r = t.record; const gp = r.w + r.l + r.t || 1; const pct = (r.w + r.t / 2) / gp;
    const expected = clamp(0.78 - talentRank(s, t.id) * 0.017, 0.25, 0.75);
    const tenure = s.season - (hc.since ?? s.season) + 1;
    (hc.record ??= { w: 0, l: 0, t: 0, pw: 0, pl: 0 }); hc.record.w += r.w; hc.record.l += r.l; hc.record.t += r.t;
    hc.hotSeat = Math.round(clamp((expected - pct) * 180 + (50 - t.owner.patience) * 0.5 + (tenure >= 3 ? 10 : tenure === 1 ? -25 : 0) - ((hc.ratings.reputation ?? 60) - 60) * 0.5, 0, 100));
    hc.ratings.reputation = Math.round(clamp((hc.ratings.reputation ?? 60) + (pct - expected) * 22, 20, 99));
    if (t.id === s.userTeam) { if (hc.hotSeat > 60) msg(s, 'owner', t.owner.name, `About ${hc.name}`, `${t.owner.name}: "I am not happy with where this is going under ${hc.name}. It is your call, but I would understand a change."`, { screen: 'personnel' }); continue; }
    if (rand(s) < (hc.hotSeat - 45) / 60) fireCoach(s, t.id, 'HC');
  }
}
/** Contracts tick down each league year; expired staff leave unless re-signed by AI clubs. */
export function staffContractsTick(s: GameState) {
  for (const c of Object.values(s.coaches)) if (c.team) { c.contract.years = Math.max(0, c.contract.years - 1); if (c.contract.years === 0) { if (c.team === s.userTeam) msg(s, 'staff', c.name, `${c.name}'s contract is up`, `${COACH_LABEL[c.role]} ${c.name} is in the last year of his deal. Extend him on the Personnel page or he may leave next winter.`, { screen: 'personnel' }); c.contract.years = 1; } c.age++; }
  for (const st of Object.values(s.staff)) { st.age++; if (st.team) { st.contract.years = Math.max(0, st.contract.years - 1); if (st.contract.years === 0) { if (st.team === s.userTeam) msg(s, 'staff', st.name, `${st.name}'s contract has expired`, `${STAFF_LABEL[st.role]} ${st.name} is now working year to year at ${fmtMoney(st.contract.salary, 2)}.`, { screen: 'personnel' }); st.contract.years = 1; } } }
}
export function fireStaff(s: GameState, role: StaffRole) { const t = s.teams[s.userTeam]; const st = s.staff[t[STAFF_SLOT[role]] ?? '']; if (!st) return; st.team = null; st.contract.years = 0; t[STAFF_SLOT[role]] = null; tx(s, t.id, 'staff', `${t.nick} part ways with ${STAFF_LABEL[role].toLowerCase()} ${st.name}`); }
