import type { ComponentType } from 'preact';
import './home/home.css';
import { Office } from './home/office';
import { Inbox } from './home/inbox';
import { GmHistory } from './home/gmhistory';
import { Options } from './home/options';
import { Standings } from './home/standings';
import { Scores, GameScreen } from './home/scores';
import { Leaders } from './home/leaders';
import { Teams, TeamPage } from './home/teams';
import { News, LeagueTx } from './home/news';
// Screens in this group register here: screen id -> component. Components receive the route params as props.
export const SCREENS_HOME: Record<string, ComponentType<any>> = {
  home: Office, inbox: Inbox, gmhistory: GmHistory, options: Options,
  standings: Standings, scores: Scores, game: GameScreen, leaders: Leaders, teams: Teams, team: TeamPage, news: News, leaguetx: LeagueTx,
};
