import type { ComponentType } from 'preact';
import './team/team.css';
import { DepthChart } from './team/depth';
import { Roster } from './team/roster';
import { Injuries, Schedule, TeamStats, TransactionsLog } from './team/misc';
import { PlayerPage } from './team/player';
import { ProspectPage } from './team/prospect';
import { ContractScreen } from './team/contract';
import { Players, FreeAgents, Waivers } from './team/market';
// Screens in this group register here: screen id -> component. Components receive the route params as props.
export const SCREENS_TEAM: Record<string, ComponentType<any>> = {
  depth: DepthChart, roster: Roster, injuries: Injuries, schedule: Schedule, teamstats: TeamStats, transactions: TransactionsLog,
  player: PlayerPage, prospect: ProspectPage, contract: ContractScreen,
  players: Players, freeagents: FreeAgents, waivers: Waivers,
};
