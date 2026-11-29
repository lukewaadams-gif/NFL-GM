// Core data model. The whole game state is one plain JSON-serialisable object (GameState).
// Engine functions take the state and mutate it in place. Money is in $ millions. Dates are 'YYYY-MM-DD'.

export type Pos = 'QB' | 'RB' | 'FB' | 'WR' | 'TE' | 'OT' | 'OG' | 'C' | 'EDGE' | 'DT' | 'LB' | 'CB' | 'S' | 'K' | 'P' | 'LS';
export const OFF_POS: Pos[] = ['QB', 'RB', 'FB', 'WR', 'TE', 'OT', 'OG', 'C'];
export const DEF_POS: Pos[] = ['EDGE', 'DT', 'LB', 'CB', 'S'];
export const ST_POS: Pos[] = ['K', 'P', 'LS'];
export const ALL_POS: Pos[] = [...OFF_POS, ...DEF_POS, ...ST_POS];
export type PosGroup = 'QB' | 'RB' | 'WR/TE' | 'OL' | 'DL/Edge' | 'LB' | 'DB' | 'K/P';
export const POS_GROUPS: PosGroup[] = ['QB', 'RB', 'WR/TE', 'OL', 'DL/Edge', 'LB', 'DB', 'K/P'];
export const GROUP_OF: Record<Pos, PosGroup> = {
  QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR/TE', TE: 'WR/TE', OT: 'OL', OG: 'OL', C: 'OL', EDGE: 'DL/Edge', DT: 'DL/Edge', LB: 'LB', CB: 'DB', S: 'DB', K: 'K/P', P: 'K/P', LS: 'K/P',
};

export type Attrs = Record<string, number>; // 25-99, keys depend on position (see pack.meta.attrs) plus spd/str/agi/awr

export interface Personality {
  leadership: number; workEthic: number; loyalty: number; greed: number; winner: number; intelligence: number; temperament: number; durability: number;
}

export interface ContractYear {
  y: number;          // league year
  base: number;       // base (paragraph 5) salary
  pro: number;        // signing-bonus proration charged this year
  roster: number;     // roster bonuses
  workout: number;    // workout and other bonuses
  option: number;     // option-bonus proration
  gtd: number;        // guaranteed part of base+roster+workout this year
  void: boolean;      // void year: only proration, contract ends before it
  incentives?: number; // likely-to-be-earned incentives counted this year
}
export interface Contract {
  signed: number; years: ContractYear[]; apy: number; total: number; gtdTotal: number;
  rookie: boolean; ntc: boolean; source?: string;
  fifthYearOption?: 'available' | 'exercised' | 'declined';
  tag?: 'franchise' | 'transition' | 'rfa' | 'erfa';
  restructured?: number[]; // years in which a restructure was done
  vsb?: boolean; tender?: string; nltbe?: number;
}

export type RosterStatus = 'A' | 'PS' | 'IR' | 'PUP' | 'SUSP' | 'FA' | 'RET' | 'DRAFT';
export interface Injury { desc: string; weeksLeft?: number; returnWeek?: number | null; seasonEnding?: boolean; date?: string; canReturn?: boolean }

export interface SeasonStatLine { [k: string]: number } // g, gs, snaps, cmp, att, pyd, ptd, int, sk, car, ryd, rtd, tgt, rec, recyd, rectd, tkl, tfl, sacks, qbh, ints, pd, ff, fgm, fga, xpm, xpa, punts, puntyd ...

export interface Player {
  id: string; name: string; first: string; last: string; pos: Pos;
  team: string | null; status: RosterStatus;
  bd: string | null; age: number; ht: number | null; wt: number | null; college: string | null; exp: number; jersey: number | null;
  ovr: number; pot: number; attrs: Attrs; potAttrs?: Attrs; pers: Personality;
  draft?: { year: number; round: number | null; pick: number | null; team: string | null };
  contract?: Contract;
  extension?: Contract;            // agreed extension that starts when the current deal ends
  inj?: Injury;
  morale: number;                   // 0-100
  moraleNotes?: string[];
  role?: 'star' | 'starter' | 'rotation' | 'backup';  // expectation
  trainingFocus?: string | null;    // attribute key or null (staff decides)
  posXp?: Partial<Record<Pos, number>>; // 0-100 familiarity with other positions
  stats: Record<string, SeasonStatLine>;  // by season, simulated
  gameLog?: { gid: string; week: number; opp: string; line: SeasonStatLine }[];
  ratingHistory?: { date: string; ovr: number; pot: number }[];
  onBlock?: boolean; shopped?: boolean; holdout?: boolean; tradeRequest?: boolean;
  psElevations?: number; irReturnUsed?: boolean; acquired?: string; yearsWithTeam?: number;
  fictional?: boolean;
  lastTeam?: string | null; faStatus?: string;
}

export interface OwnerProfile { name: string; patience: number; spending: number; meddling: number }
export interface AiGmProfile { name: string; tradeFreq: number; favorPicks: number; faSpend: number; risk: number }
export interface OwnerGoal { id: string; text: string; byYear: number; kind: 'wins' | 'playoffs' | 'division' | 'title' | 'youth' | 'payroll' | 'profit' | 'attendance' | 'draft' | 'star'; target: number; status: 'open' | 'met' | 'failed'; progress?: string; weight: number }

export interface TeamFinance {
  ticketPrice: number; cashBudget: number;          // owner-set cash spending limit on players this year
  scoutingCollege: number; scoutingPro: number;     // $M budgets
  staffBudget: number;
  season: { gate: number; media: number; merch: number; playoff: number; playerCash: number; staffCash: number; scouting: number; other: number; attendance: number; homeGames: number };
  history: { year: number; revenue: number; expenses: number; profit: number; attendance: number }[];
  fanInterest: number; // 0-100
}

export interface Team {
  id: string; city: string; nick: string; name: string; conf: 'AFC' | 'NFC'; div: 'North' | 'South' | 'East' | 'West'; colors: string[];
  owner: OwnerProfile; gm: AiGmProfile; stadiumCapacity: number; market: number; fanLoyalty: number;
  deadMoney: Record<string, number>;      // by league year, $M
  deadMoneyEstimated?: boolean;
  capRollover: Record<string, number>;    // carried into that year
  capAdjust?: Record<string, number>;
  depth: Record<string, string[]>;        // depth chart slot -> ordered player ids (slots defined in depth.ts)
  depthLocked?: boolean;                  // user set it by hand
  hc: string | null; oc: string | null; dc: string | null; stc: string | null;      // coach ids
  scout: string | null; trainer: string | null; strength: string | null; doctor: string | null; // staff ids
  offScheme: string; defScheme: string;   // scheme ids (see schemes.ts), follow the play-caller
  record: { w: number; l: number; t: number; pf: number; pa: number; divW: number; divL: number; confW: number; confL: number; streak: number };
  finance: TeamFinance;
  goals: OwnerGoal[];
  needs?: Partial<Record<Pos, number>>;   // 0-100 need score, recomputed by AI
  strategy?: 'contend' | 'neutral' | 'rebuild';
  psProtected?: string[];
  tagsUsed?: Record<string, string>;      // year -> player id
  eliminated?: boolean; playoffSeed?: number | null;
  june1Used?: Record<string, number>;
}

export type CoachRole = 'HC' | 'OC' | 'DC' | 'STC';
export interface Coach {
  id: string; name: string; role: CoachRole; team: string | null; age: number;
  scheme: string;                 // scheme id; HC has offScheme/defScheme leaning
  schemeLabel?: string; playCaller?: 'offense' | 'defense' | 'none' | 'yes' | 'no';
  ratings: Record<string, number>;  // HC: leadership, gameMgmt, offense, defense, development, discipline; coordinators: scheme, playCalling, development, adaptability; all: ego, reputation
  tend: Partial<CoachTendencies>;
  contract: { salary: number; years: number };
  since?: number; bio?: string; reputationText?: string; strengths?: string[]; weaknesses?: string[]; previous?: { years: string; team: string; role: string }[];
  record?: { w: number; l: number; t: number; pw: number; pl: number };
  hotSeat?: number;               // 0-100
  real: boolean; pers?: Personality;
}
export interface CoachTendencies {
  passRate: number;        // neutral-situation pass rate 0-1
  deepRate: number;        // share of passes thrown 20+ air yards
  playAction: number; motion: number; shotgun: number; noHuddle: number; screen: number;
  fourthDown: number;      // aggressiveness 0-1
  pace: number;            // seconds per play, lower = faster
  blitz: number; manCov: number; lightBox: number; twoHigh: number;
  runGap: number;          // 0 = zone-run heavy, 1 = gap/power heavy
}

export type StaffRole = 'SCOUT' | 'TRAINER' | 'STRENGTH' | 'DOCTOR';
export interface Staff {
  id: string; name: string; role: StaffRole; team: string | null; age: number; exp: number;
  ratings: Record<string, number>;
  // SCOUT: nfl, sec, big10, big12, acc ; pref: -1 favours traits/tools .. +1 favours production
  // TRAINER: rehabLegs, rehabArms, rehabBack, rehabOther, fatigue
  // STRENGTH: prevLegs, prevArms, prevBack, prevOther, physicalDev
  // DOCTOR: diagnosis, draftMedical, surgery
  pref?: number;
  contract: { salary: number; years: number };
  demand?: { salary: number; years: number };
  pers?: Personality;
}

export interface Prospect {
  id: string; name: string; pos: Pos; school: string; conf: string; classYear: string; age: number; ht: number | null; wt: number | null;
  ovr: number; pot: number; attrs: Attrs; potAttrs?: Attrs; pers: Personality;
  consensusRank: number | null;      // media big-board rank
  mediaGrade: number;                // media estimate of ovr (noisy)
  combine?: { forty?: number; bench?: number; vertical?: number; broad?: number; cone?: number; shuttle?: number; done: boolean };
  medical: number;                   // true medical risk 0-100 (hidden)
  character: number;                 // true character concern 0-100 (hidden)
  collegeStats?: { season: number; line: Record<string, number> }[];
  notes?: string; real: boolean; declared?: boolean;
  drafted?: { team: string; round: number; pick: number };
}

export interface ScoutView {             // what the user's scout currently believes about a player/prospect
  ovr: number; pot: number; attrs: Attrs; acc: number;  // acc 0-1
  pers?: Partial<Personality>; medicalGrade?: string; characterFlag?: boolean; report?: string;
  history: { date: string; ovr: number; pot: number; acc: number }[];
  visited?: boolean;
}

export interface DraftPick { season: number; round: number; orig: string; owner: string; pick?: number; comp?: boolean; condition?: PickCondition; used?: string }
export interface PickCondition { text: string; kind: 'snaps' | 'playoffs' | 'probowl'; threshold: number; playerId?: string; upgradeRound?: number; voidIfNot?: boolean }

export interface Game {
  id: string; season: number; week: number; date: string; time?: string; home: string; away: string;
  type: 'REG' | 'WC' | 'DIV' | 'CON' | 'SB';
  played: boolean; homeScore?: number; awayScore?: number; ot?: boolean;
  quarters?: [number[], number[]];   // home, away by quarter
  box?: GameBox; attendance?: number;
}
export interface GameBox {
  team: Record<string, TeamGameStats>;
  players: Record<string, SeasonStatLine>;     // player id -> stat line for this game
  drives?: DriveSummary[];
  pbp?: string[];                               // text play-by-play (kept only for the user's team and playoffs)
  scoring?: string[];
  injuries?: { pid: string; desc: string; weeks: number }[];
  potg?: string;
}
export interface TeamGameStats { pts: number; plays: number; yds: number; passYds: number; rushYds: number; firstDowns: number; to: number; sacks: number; pen: number; penYds: number; top: number; thirdAtt: number; thirdConv: number; fourthAtt: number; fourthConv: number; punts: number; passAtt?: number; passCmp?: number; rushAtt?: number; sackYds?: number; sacksTaken?: number; intThrown?: number; fumLost?: number; fgm?: number; fga?: number; tds?: number }
export interface DriveSummary { team: string; q: number; start: number; plays: number; yds: number; result: string }

export type MessageKind = 'trade' | 'contract' | 'chemistry' | 'news' | 'injury' | 'owner' | 'staff' | 'scouting' | 'league' | 'transaction' | 'draft';
export interface Message {
  id: string; date: string; kind: MessageKind; from: string; subject: string; body: string; read: boolean; important?: boolean;
  link?: { screen: string; params?: Record<string, string | number> };
}
export interface NewsItem { id: string; date: string; headline: string; body: string; team?: string; tags?: string[]; storyline?: string }

export interface OfferTerms {
  years: number;
  salaries: number[];        // base salary per year
  signingBonus: number;      // prorated over up to 5 years (incl. void years)
  rosterBonus: number[];     // per year
  gtdYears: number;          // number of leading years whose base is fully guaranteed
  voidYears: number;
  incentives: number;        // per year, not likely to be earned unless stated
  ntc: boolean;
}
export interface ContractOffer {
  id: string; pid: string; team: string; terms: OfferTerms; date: string; kind: 'fa' | 'extension' | 'staff' | 'ps';
  status: 'pending' | 'accepted' | 'rejected' | 'withdrawn'; byUser?: boolean; score?: number;
}
export interface Negotiation {   // one per player (or coach/staff) the user is talking to
  pid: string; demand: OfferTerms; mood: number;         // 0-100
  decisionDate: string | null; history: { date: string; who: 'you' | 'agent'; text: string; terms?: OfferTerms }[];
  refusesToTalk?: string;                                 // reason
  interest: { team: string; level: number }[];          // rival interest shown to the user
  context?: string; team?: string; opened?: string; askMult?: number; rounds?: number; refusalKind?: string; closed?: string; ai?: boolean; lastDrift?: string;
}

export type TradeAsset =
  | { t: 'player'; pid: string; paidDown?: number }
  | { t: 'pick'; season: number; round: number; orig: string; condition?: PickCondition; swapWith?: { season: number; round: number; orig: string } };
export interface TradeProposal {
  id: string; date: string; from: string; to: string; give: TradeAsset[]; get: TradeAsset[];   // "give"/"get" from the point of view of `from`
  status: 'draft' | 'pending' | 'accepted' | 'rejected' | 'countered' | 'expired'; byUser?: boolean; note?: string; respondBy?: string;
}

export interface Transaction { date: string; team: string | null; kind: string; text: string; pids?: string[]; payload?: any }

export type Automation = 'you' | 'staff';
export interface Settings {
  role: 'GM' | 'OWNER_GM';
  canBeFired: boolean;
  ratingsHidden: boolean;          // true = scout estimates (default), false = true ratings
  fullCapRules: boolean;
  tradeFrequency: number;          // 0-100
  tradeDifficulty: number;         // 0-100
  aiFavor: number;                 // -100 (favour veterans) .. +100 (favour picks/youth)
  draftClock: boolean;
  simStops: { trades: boolean; injuries: boolean; deadlines: boolean; people: boolean };
  auto: Record<AutoTask, Automation>;
}
export type AutoTask = 'depthChart' | 'gamePlan' | 'rosterMoves' | 'practiceSquad' | 'waivers' | 'injuredReserve' | 'freeAgents' | 'extensions' | 'tagsTenders' | 'restructures'
  | 'trades' | 'draft' | 'udfa' | 'scouting' | 'trainingFocus' | 'staffHiring' | 'coachHiring' | 'budgets' | 'ticketPrice';
export const AUTO_TASKS: { key: AutoTask; label: string; lockedBy?: 'HC' | 'OWNER' }[] = [
  { key: 'depthChart', label: 'Setting the Depth Chart', lockedBy: 'HC' },
  { key: 'gamePlan', label: 'Weekly Game Plan', lockedBy: 'HC' },
  { key: 'rosterMoves', label: '53-Man Roster Moves (Cuts, Promotions)' },
  { key: 'practiceSquad', label: 'Practice Squad Signings and Elevations' },
  { key: 'waivers', label: 'Waiver Claims' },
  { key: 'injuredReserve', label: 'Injured Reserve and Return Designations' },
  { key: 'freeAgents', label: 'Signing Free Agents' },
  { key: 'extensions', label: 'Contract Extensions' },
  { key: 'tagsTenders', label: 'Franchise Tags, Tenders and Fifth-Year Options' },
  { key: 'restructures', label: 'Restructures and Cap Compliance' },
  { key: 'trades', label: 'Initiate / React to Trades' },
  { key: 'draft', label: 'Drafting Players' },
  { key: 'udfa', label: 'Undrafted Free Agent Signings' },
  { key: 'scouting', label: 'Scouting Assignments and Draft Board' },
  { key: 'trainingFocus', label: 'Player Training Focus' },
  { key: 'staffHiring', label: 'Hire / Fire Scout, Trainer, Strength Coach, Doctor' },
  { key: 'coachHiring', label: 'Hire / Fire Head Coach' },
  { key: 'budgets', label: 'Scouting and Staff Budgets', lockedBy: 'OWNER' },
  { key: 'ticketPrice', label: 'Ticket Price', lockedBy: 'OWNER' },
];

export type Phase = 'REGULAR' | 'PLAYOFFS' | 'POSTSEASON' | 'TAGS' | 'FREE_AGENCY' | 'PRE_DRAFT' | 'DRAFT' | 'POST_DRAFT' | 'CAMP' | 'DONE';
export interface CalendarEvent { date: string; key: string; label: string; phase?: Phase; deadline?: boolean }

export interface ScoutingState {
  effort: Record<string, Partial<Record<PosGroup, number>>>;   // conference key ('SEC','Big Ten','Big 12','ACC','NFL') -> group -> pips 0-3
  pool: number;                   // total pips available (from budget)
  watch: string[];                // prospect ids with extra focus
  visits: string[];               // top-30 visits used
  board: string[];                // user's draft board (ordered prospect ids)
  dnd: string[];                  // do-not-draft
  tiers?: Record<string, number>;
  views: Record<string, ScoutView>;   // by player or prospect id
}

export interface DraftState {
  season: number; order: DraftPick[]; current: number; done: boolean; paused: boolean;
  log: { pick: number; round: number; team: string; pid: string; note?: string }[];
  udfaOpen?: boolean; grades?: Record<string, { grade: string; text: string }>;
  needsAtStart?: Record<string, Partial<Record<Pos, number>>>;
}

export interface GmProfile { name: string; age: number; background: string; reputation: number; hired: number; contractYears: number; salary: number; fired?: boolean;
  history: { season: number; team: string; w: number; l: number; t: number; playoff: string | null; ownerGrade?: string; fired?: boolean }[] }

export interface GameState {
  version: number; seed: number; rng: number;
  date: string; season: number; week: number; phase: Phase;
  userTeam: string; gmProfile: GmProfile; settings: Settings;
  capByYear: Record<string, number>;
  teams: Record<string, Team>;
  players: Record<string, Player>;
  coaches: Record<string, Coach>;
  staff: Record<string, Staff>;
  prospects: Record<string, Prospect>;
  picks: DraftPick[];
  games: Game[];
  calendar: CalendarEvent[];
  inbox: Message[]; news: NewsItem[]; transactions: Transaction[];
  offers: ContractOffer[]; negotiations: Record<string, Negotiation>;
  trades: TradeProposal[]; tradeLog: { date: string; teams: string[]; text: string }[];
  shopsToday: number;
  scouting: ScoutingState;
  draft: DraftState | null;
  waivers: { pid: string; from: string; until: string; claims: string[] }[];
  history: { team: string; season: number; w: number; l: number; t: number; playoff: string | null; champion: boolean }[];
  awards: { season: number; name: string; pid?: string; team?: string }[];
  realStats: Record<string, Record<string, Record<string, number | string>>>;
  draftValues: Record<string, number>;
  meta: PackMeta;
  flags: Record<string, boolean | number | string>;
  stop?: { reason: string; link?: Message['link'] } | null;   // why a multi-day sim stopped
  uid: number;
}

export interface PackMeta {
  season: number; startDate: string; cap: Record<string, number>; built: string; notes: string[];
  positions: Pos[]; attrs: Record<string, string[]>; ath: string[]; ovrWeights: Record<string, Record<string, number>>;
  minSalary: Record<string, number>; psSalary: number;
}
export interface DataPack {
  meta: PackMeta; teams: any[]; players: any[]; realStats: GameState['realStats']; schedule: any[]; picks: DraftPick[];
  history: GameState['history']; coachRecords: Record<string, { w: number; l: number; t: number; pw: number; pl: number; first: number; last: number }>;
  draftValues: Record<string, number>;
  coaches?: any[]; staffPool?: any[]; prospects?: any[]; coachCandidates?: any[]; teamTendencies?: Record<string, Partial<CoachTendencies>>;
}
