import type { CalendarEvent, GameState, Phase } from './types';

// League calendar for the prototype: the 2026 season and the 2027 offseason. Dates are close to the real ones.
export function buildCalendar(): CalendarEvent[] {
  const e = (date: string, key: string, label: string, phase?: Phase, deadline = false): CalendarEvent => ({ date, key, label, phase, deadline });
  return [
    e('2026-09-09', 'kickoff', 'Week 1 Kickoff', 'REGULAR'),
    e('2026-11-03', 'tradeDeadline', 'Trade Deadline (4 PM ET)', undefined, true),
    e('2027-01-10', 'seasonEnd', 'Regular Season Ends'),
    e('2027-01-11', 'blackMonday', 'Coaching Changes Begin', 'PLAYOFFS'),
    e('2027-01-16', 'wildCard', 'Wild Card Round Begins'),
    e('2027-01-23', 'divisional', 'Divisional Round'),
    e('2027-01-31', 'conference', 'Conference Championships'),
    e('2027-02-14', 'superBowl', 'Super Bowl LXI'),
    e('2027-02-15', 'offseason', 'Offseason Begins: Awards and Owner Review', 'POSTSEASON'),
    e('2027-02-16', 'tagWindow', 'Franchise Tag Window Opens', 'TAGS'),
    e('2027-02-22', 'combine', 'Scouting Combine'),
    e('2027-03-02', 'tagDeadline', 'Franchise / Transition Tag Deadline', undefined, true),
    e('2027-03-08', 'tampering', 'Legal Tampering Period Opens'),
    e('2027-03-10', 'leagueYear', 'New League Year: Free Agency Opens', 'FREE_AGENCY', true),
    e('2027-03-15', 'proDays', 'Pro Days Begin'),
    e('2027-04-01', 'visits', 'Top-30 Pre-Draft Visits Begin', 'PRE_DRAFT'),
    e('2027-04-21', 'visitsEnd', 'Pre-Draft Visits End', undefined, true),
    e('2027-04-22', 'draft', 'NFL Draft', 'DRAFT'),
    e('2027-04-25', 'udfa', 'Undrafted Free Agency', 'POST_DRAFT'),
    e('2027-05-03', 'fifthYear', 'Fifth-Year Option Deadline', undefined, true),
    e('2027-06-02', 'june1', 'Post-June 1 Releases Take Effect'),
    e('2027-07-15', 'tagExtension', 'Deadline to Extend Tagged Players', undefined, true),
    e('2027-07-21', 'camp', 'Training Camp Opens', 'CAMP'),
    e('2027-08-31', 'cutdown', 'Roster Cutdown to 53 (4 PM ET)', undefined, true),
    e('2027-09-01', 'practiceSquads', 'Waiver Claims and Practice Squads'),
    e('2027-09-08', 'end', 'Week 1, 2027: End of Prototype', 'DONE'),
  ];
}
export const eventOn = (s: GameState, date: string) => s.calendar.filter(c => c.date === date);
export const nextEvents = (s: GameState, n = 8) => s.calendar.filter(c => c.date > s.date).slice(0, n);
export const eventDate = (s: GameState, key: string) => s.calendar.find(c => c.key === key)?.date ?? '9999-12-31';
export const isAfter = (s: GameState, key: string) => s.date >= eventDate(s, key);
