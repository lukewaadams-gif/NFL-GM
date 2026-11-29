import type { GameState, DataPack, Player, Team, Coach, Settings, AutoTask, Game, Pos, CoachTendencies, StaffRole } from './types';
import { AUTO_TASKS } from './types';
import { setOvrWeights, refreshOvr } from './ratings';
import { emptyRecord } from './standings';
import { buildCalendar } from './calendar';
import { initFinance, generateGoals } from './owner';
import { makeStaff, makeCoachCandidate } from './people';
import { autoDepth } from './depth';
import { expectedRole } from './morale';
import { completeRealProspect, generateFiller } from './prospects';
import { rookieContract, teamCapSummary, minimumContract, practiceSquadContract } from './cap';
import { teamNeeds, teamStrategy } from './value';
import { autoAllocate, autoBoard } from './scouting';
import { DEFAULT_TEND, SCHEME } from './schemes';
import { msg } from './inbox';
import { clamp, round } from './util';

export interface NewGameOptions { userTeam: string; gmName: string; gmAge?: number; background?: string; role?: Settings['role']; seed?: number; canBeFired?: boolean; ratingsHidden?: boolean; fullCapRules?: boolean }

export function defaultSettings(role: Settings['role'] = 'GM'): Settings {
  const auto = {} as Record<AutoTask, 'you' | 'staff'>;
  for (const t of AUTO_TASKS) auto[t.key] = 'you';
  // sensible OOTP-like defaults: the coach runs the field, the user runs the front office
  auto.depthChart = 'staff'; auto.gamePlan = 'staff'; auto.trainingFocus = 'staff'; auto.practiceSquad = 'staff';
  if (role === 'GM') { auto.budgets = 'staff'; auto.ticketPrice = 'staff'; }
  return { role, canBeFired: true, ratingsHidden: true, fullCapRules: true, tradeFrequency: 50, tradeDifficulty: 60, aiFavor: 0, draftClock: false,
    simStops: { trades: true, injuries: true, deadlines: true, people: true }, auto };
}

const ESPN_KEYS: Record<string, string> = {
  'passing.completions': 'cmp', 'passing.passingAttempts': 'att', 'passing.passingYards': 'pyd', 'passing.passingTouchdowns': 'ptd', 'passing.interceptions': 'int',
  'rushing.rushingAttempts': 'car', 'rushing.rushingYards': 'ryd', 'rushing.rushingTouchdowns': 'rtd', 'receiving.receptions': 'rec', 'receiving.receivingYards': 'recyd', 'receiving.receivingTouchdowns': 'rectd',
  'defensive.totalTackles': 'tkl', 'defensive.sacks': 'sacks', 'defensive.interceptions': 'ints', 'defensive.passesDefended': 'pd', 'defensive.fumblesForced': 'ff', 'defensive.tacklesForLoss': 'tfl',
};
function mapCollegeLine(line: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k in line) { const m = ESPN_KEYS[k]; if (m) out[m] = line[k]; }
  return out;
}

/** Build a fresh GameState at the start of Week 1, 2026 from the data pack. */
export function newGame(pack: DataPack, opts: NewGameOptions): GameState {
  setOvrWeights(pack.meta);
  const seed = opts.seed ?? 20260909;
  const s: GameState = {
    version: 1, seed, rng: seed | 0, date: pack.meta.startDate, season: pack.meta.season, week: 1, phase: 'REGULAR',
    userTeam: opts.userTeam,
    gmProfile: { name: opts.gmName, age: opts.gmAge ?? 40, background: opts.background ?? 'Scouting', reputation: 50, hired: pack.meta.season, contractYears: 4, salary: 3, history: [] },
    settings: defaultSettings(opts.role ?? 'GM'),
    capByYear: { ...pack.meta.cap }, teams: {}, players: {}, coaches: {}, staff: {}, prospects: {}, picks: pack.picks.map(p => ({ ...p })), games: [], calendar: buildCalendar(),
    inbox: [], news: [], transactions: [], offers: [], negotiations: {}, trades: [], tradeLog: [], shopsToday: 0,
    scouting: { effort: {}, pool: 0, watch: [], visits: [], board: [], dnd: [], views: {} }, draft: null, waivers: [],
    history: pack.history.slice(), awards: [], realStats: pack.realStats, draftValues: pack.draftValues, meta: pack.meta, flags: {}, stop: null, uid: 0,
  };
  if (opts.canBeFired != null) s.settings.canBeFired = opts.canBeFired;
  if (opts.ratingsHidden != null) s.settings.ratingsHidden = opts.ratingsHidden;
  if (opts.fullCapRules != null) s.settings.fullCapRules = opts.fullCapRules;
  if (s.settings.role === 'OWNER_GM') s.settings.canBeFired = false;

  // ---- teams
  for (const t of pack.teams) {
    const team: Team = {
      id: t.id, city: t.city, nick: t.nick, name: t.name, conf: t.conf, div: t.div, colors: t.colors, owner: t.owner, gm: t.gm, stadiumCapacity: t.stadiumCapacity, market: t.market, fanLoyalty: t.fanLoyalty,
      deadMoney: { ...(t.deadMoney ?? {}) }, deadMoneyEstimated: t.deadMoneyEstimated, capRollover: {}, capAdjust: {}, depth: {}, hc: null, oc: null, dc: null, stc: null, scout: null, trainer: null, strength: null, doctor: null,
      offScheme: 'west_coast', defScheme: 'cover3', record: emptyRecord(), finance: undefined as any, goals: [],
    };
    team.finance = initFinance(team, s.capByYear[String(s.season)]);
    s.teams[t.id] = team;
  }

  // ---- players
  for (const raw of pack.players) {
    const p: Player = { ...raw, morale: 68, stats: {}, attrs: { ...raw.attrs }, pers: { ...raw.pers } };
    if (p.contract) p.contract = JSON.parse(JSON.stringify(p.contract));
    refreshOvr(p);
    p.role = expectedRole(p);
    p.yearsWithTeam = p.draft?.team === p.team ? Math.max(1, p.exp) : Math.min(p.exp, 2);
    p.ratingHistory = [{ date: s.date, ovr: p.ovr, pot: p.pot }];
    if (p.inj && p.status === 'IR') { const wk = (raw.inj?.returnWeek as number | null) ?? null; p.inj = { desc: 'Injured (reserve list)', weeksLeft: wk ? Math.max(1, wk - 1) : 30, seasonEnding: !wk, canReturn: !!wk }; }
    s.players[p.id] = p;
  }
  // drafted rookies whose real contract was not in the cap data get their slotted rookie deal; flag rookie deals
  for (const p of Object.values(s.players)) {
    const c = p.contract; if (!c) continue;
    if (p.draft?.pick && p.draft.year === s.season && c.source === 'estimated-minimum') p.contract = rookieContract(s, p.draft.pick, s.season, p.draft.round ?? undefined);
    else if (p.draft?.pick && c.signed === p.draft.year && p.exp <= 4) { c.rookie = true; if (p.draft.round === 1 && !c.fifthYearOption && c.years.filter(y => !y.void).length >= 1) c.fifthYearOption = p.exp === 3 ? 'available' : c.fifthYearOption; }
    else if (!c.years.length) p.contract = minimumContract(p.exp, s.season);
  }

  // ---- opening rosters: the Week 1 snapshot counts game-day practice-squad elevations as active; put each club at 53 and 17
  for (const t of Object.values(s.teams)) {
    const act = Object.values(s.players).filter(p => p.team === t.id && p.status === 'A');
    const extra = act.length - 53;
    if (extra > 0) {
      const cnt: Record<string, number> = {}; for (const p of act) if (!p.inj) cnt[p.pos] = (cnt[p.pos] ?? 0) + 1;
      const keep: Record<string, number> = { K: 1, P: 1, LS: 1, QB: 2 }; let left = extra;
      for (const p of act.slice().sort((a, b) => (a.contract?.source === 'estimated-minimum' ? 0 : 1) - (b.contract?.source === 'estimated-minimum' ? 0 : 1) || a.ovr - b.ovr)) {
        if (left <= 0) break; if ((cnt[p.pos] ?? 0) <= (keep[p.pos] ?? 2) && !p.inj) continue;
        p.status = 'PS'; p.contract = practiceSquadContract(s, p.exp, s.season); if (!p.inj) cnt[p.pos]--; left--;
      }
    }
    const ps = Object.values(s.players).filter(p => p.team === t.id && p.status === 'PS').sort((a, b) => a.pot - b.pot);
    for (const p of ps.slice(0, Math.max(0, ps.length - 17))) { p.team = null; p.status = 'FA'; p.contract = undefined; p.lastTeam = t.id; }
  }

  // ---- coaches (Week 1 holders); later interim hires and fictional candidates go to the pool
  const tendFor = (teamId: string): Partial<CoachTendencies> => (pack.teamTendencies?.[teamId] ?? {});
  for (const c of pack.coaches ?? []) {
    const coach: Coach = {
      id: c.id, name: c.name, role: c.role, team: c.week1 ? c.team : null, age: c.age, scheme: c.scheme, schemeLabel: c.schemeLabel, playCaller: c.playCaller, ratings: { ...c.ratings }, tend: {},
      contract: c.week1 ? { ...c.contract } : { salary: c.contract.salary, years: 0 }, since: c.since, bio: c.schemeText, reputationText: c.reputationText, strengths: c.strengths, weaknesses: c.weaknesses,
      previous: c.previous, record: c.record ?? undefined, real: true, hotSeat: 0,
    };
    (coach as any).mentors = c.mentors; (coach as any).tendencyNotes = c.tendencyNotes; (coach as any).accomplishments = c.accomplishments; (coach as any).hcSide = c.hcSide; (coach as any).playCallerNote = c.playCallerNote;
    for (const k of ['leadership', 'gameMgmt', 'offense', 'defense', 'development', 'discipline', 'scheme', 'playCalling', 'adaptability', 'ego', 'reputation']) if (coach.ratings[k] == null && ((coach.role === 'HC') === ['leadership', 'gameMgmt', 'offense', 'defense', 'discipline'].includes(k) || ['development', 'ego', 'reputation'].includes(k))) coach.ratings[k] = 60;
    s.coaches[coach.id] = coach;
    if (coach.team) { const t = s.teams[coach.team]; const slot = ({ HC: 'hc', OC: 'oc', DC: 'dc', STC: 'stc' } as const)[coach.role]; if (!t[slot]) t[slot] = coach.id; else coach.team = null; }
  }
  for (const t of Object.values(s.teams)) {
    for (const [slot, role] of [['hc', 'HC'], ['oc', 'OC'], ['dc', 'DC'], ['stc', 'STC']] as const) if (!t[slot]) { const c = makeCoachCandidate(s, role); c.team = t.id; c.contract.years = 3; s.coaches[c.id] = c; t[slot] = c.id; }
    assignSchemesAndTendencies(s, t.id, tendFor(t.id));
  }
  for (let i = 0; i < 14; i++) { const c = makeCoachCandidate(s, 'HC'); s.coaches[c.id] = c; }
  for (const role of ['OC', 'DC', 'STC'] as const) for (let i = 0; i < 18; i++) { const c = makeCoachCandidate(s, role); s.coaches[c.id] = c; }

  // ---- fictional support staff: one of each per team plus a large free-agent pool with varied skills and demands
  const ROLES: StaffRole[] = ['SCOUT', 'TRAINER', 'STRENGTH', 'DOCTOR'];
  const slotOf = { SCOUT: 'scout', TRAINER: 'trainer', STRENGTH: 'strength', DOCTOR: 'doctor' } as const;
  for (const t of Object.values(s.teams)) for (const r of ROLES) { const st = makeStaff(s, r); st.team = t.id; st.contract.years = 1 + Math.floor((st.ratings[Object.keys(st.ratings)[0]] % 3)); s.staff[st.id] = st; t[slotOf[r]] = st.id; }
  for (const r of ROLES) for (let i = 0; i < 60; i++) { const st = makeStaff(s, r); s.staff[st.id] = st; }

  // ---- schedule
  for (const g of pack.schedule) { const game: Game = { id: g.id, season: s.season, week: g.week, date: g.date, time: g.time, home: g.home, away: g.away, type: 'REG', played: false }; (game as any).real = g.real; s.games.push(game); }
  s.games.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  // ---- 2027 draft class: real prospects completed by the rating model, plus fictional depth where the real list is thin
  const real = pack.prospects ?? [];
  real.forEach((r: any, i: number) => {
    const pr = completeRealProspect(s, { id: r.espnId ? 'rp_' + r.espnId : undefined, name: r.name, pos: r.pos as Pos, school: r.school ?? 'Unknown', conf: r.conf ?? 'Other', classYear: r.classYear ?? 'Senior', ht: r.ht, wt: r.wt,
      consensusRank: r.boardOrder ?? i + 1, stats: (r.stats ?? []).map((x: any) => ({ season: x.season, line: mapCollegeLine(x.line) })), notes: r.notes });
    if (!r.consensusRank) pr.consensusRank = null;
    (pr as any).sources = r.sources; (pr as any).hometown = r.hometown; (pr as any).nSources = r.nSources;
    s.prospects[pr.id] = pr;
  });
  const want: Partial<Record<Pos, number>> = { OT: 34, OG: 30, C: 14, TE: 22, K: 6, P: 6, LS: 4, S: 30, QB: 16, DT: 34, EDGE: 36 };
  for (const pos in want) { let have = Object.values(s.prospects).filter(p => p.pos === pos).length; while (have < want[pos as Pos]!) { const f = generateFiller(s, s.season + 1, pos as Pos, clamp(52 + (have % 9) * 1.5, 48, 68)); s.prospects[f.id] = f; have++; } }

  // ---- derived setup
  for (const id in s.teams) { autoDepth(s, id); s.teams[id].needs = teamNeeds(s, id); s.teams[id].strategy = teamStrategy(s, id); }
  // cap sanity: the public contract data is incomplete, so give any club that starts over the cap an adjustment that leaves a little room
  for (const id in s.teams) { const cs = teamCapSummary(s, id, s.season); if (cs.space < 2) { s.teams[id].capAdjust![String(s.season)] = round(2 - cs.space + 2, 2); } }
  for (const id in s.teams) s.teams[id].goals = generateGoals(s, id);
  autoAllocate(s); autoBoard(s);

  const t = s.teams[s.userTeam];
  msg(s, 'owner', t.owner.name, `Welcome to ${t.city}`, `You are now the general manager of the ${t.name}. ${s.settings.role === 'OWNER_GM' ? 'As owner and general manager you answer to no one.' : 'My expectations are on the Owner page.'} The season opens this week.\n\nHead coach ${s.coaches[t.hc!]?.name} sets the depth chart and game plan unless you take those over under Manager Options.`, { screen: 'owner' }, true);
  return s;
}

/** Schemes follow the play-callers; measured 2026 tendencies are attached to whoever calls each side. */
export function assignSchemesAndTendencies(s: GameState, teamId: string, measured: Partial<CoachTendencies> = {}) {
  const t = s.teams[teamId]; const hc = s.coaches[t.hc ?? ''], oc = s.coaches[t.oc ?? ''], dc = s.coaches[t.dc ?? ''];
  const hcSide = (hc as any)?.hcSide as string | undefined;
  const offCaller = hc && (hc.playCaller === 'offense') ? hc : oc ?? hc;
  const defCaller = hc && (hc.playCaller === 'defense') ? hc : dc ?? hc;
  const offScheme = SCHEME[(hc?.playCaller === 'offense' && hcSide === 'off' ? hc.scheme : oc?.scheme) ?? ''] ?? SCHEME[hcSide === 'off' ? hc?.scheme ?? '' : ''] ?? SCHEME.west_coast;
  const defScheme = SCHEME[(hc?.playCaller === 'defense' && hcSide === 'def' ? hc.scheme : dc?.scheme) ?? ''] ?? SCHEME[hcSide === 'def' ? hc?.scheme ?? '' : ''] ?? SCHEME.cover3;
  t.offScheme = offScheme.side === 'off' ? offScheme.id : 'west_coast'; t.defScheme = defScheme.side === 'def' ? defScheme.id : 'cover3';
  const m = measured as any;
  const off: Partial<CoachTendencies> = { ...SCHEME[t.offScheme].tend };
  for (const k of ['passRate', 'deepRate', 'shotgun', 'noHuddle', 'playAction', 'motion', 'screen'] as const) if (typeof m[k] === 'number') (off as any)[k] = m[k];
  if (typeof m.passRate === 'number') off.passRate = clamp(m.passRate + 0.05, 0.42, 0.7);   // measured on early downs in neutral situations; shift to an all-downs neutral rate
  if (typeof m.runMiddle === 'number') off.runGap = clamp(0.2 + m.runMiddle * 1.4, 0, 1);
  const def: Partial<CoachTendencies> = { ...SCHEME[t.defScheme].tend };
  if (typeof m.blitz === 'number') def.blitz = m.blitz; if (typeof m.lightBox === 'number') def.lightBox = m.lightBox;
  if (offCaller) offCaller.tend = { ...offCaller.tend, ...off };
  if (defCaller) defCaller.tend = { ...defCaller.tend, ...def };
  if (hc) hc.tend = { ...hc.tend, fourthDown: typeof m.fourthDown === 'number' ? clamp(m.fourthDown, 0.1, 0.95) : hc.tend.fourthDown ?? DEFAULT_TEND.fourthDown };
}

/** Merge the three data files into one pack. */
export function assemblePack(core: any, coaches: any, prospects: any): DataPack {
  return { ...core, coaches: coaches?.coaches ?? [], teamTendencies: coaches?.teamTendencies ?? {}, prospects: prospects ?? [] };
}
