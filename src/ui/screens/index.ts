import type { ComponentType } from 'preact';
import { SCREENS_HOME } from './reg_home';
import { SCREENS_TEAM } from './reg_team';
import { SCREENS_OFFICE } from './reg_office';
import { SCREENS_DEALS } from './reg_deals';
import { Fired } from './fired';
export const SCREENS: Record<string, ComponentType<any>> = { ...SCREENS_HOME, ...SCREENS_TEAM, ...SCREENS_OFFICE, ...SCREENS_DEALS, fired: Fired };
