import type { ComponentType } from 'preact';
import './office/office.css';
import { Finances } from './office/finances';
import { Owner } from './office/owner';
import { Accounting } from './office/accounting';
import { Salaries } from './office/salaries';
import { Contracts } from './office/contracts';
import { Personnel } from './office/personnel';
import { CoachProfile } from './office/coach';
// Screens in this group register here: screen id -> component. Components receive the route params as props.
export const SCREENS_OFFICE: Record<string, ComponentType<any>> = {
  finances: Finances, owner: Owner, accounting: Accounting, salaries: Salaries, contracts: Contracts, personnel: Personnel, coach: CoachProfile,
};
