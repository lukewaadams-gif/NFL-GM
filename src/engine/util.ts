export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
export const round = (x: number, d = 2) => { const m = 10 ** d; return Math.round(x * m) / m; };
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const avg = (a: number[]) => (a.length ? sum(a) / a.length : 0);
export const by = <T>(f: (t: T) => number, desc = true) => (a: T, b: T) => (desc ? f(b) - f(a) : f(a) - f(b));

const DAY = 86400000;
export const toDate = (iso: string) => new Date(iso + 'T12:00:00Z');
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (isoDate: string, n: number) => iso(new Date(toDate(isoDate).getTime() + n * DAY));
export const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY);
export const weekday = (isoDate: string) => toDate(isoDate).getUTCDay(); // 0 = Sunday
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const fmtDate = (isoDate: string, withDow = true) => { const d = toDate(isoDate); return `${withDow ? DOW[d.getUTCDay()] + ', ' : ''}${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
export const fmtMoney = (m: number, d = 1) => (Math.abs(m) >= 1 ? `$${m.toFixed(d)}M` : `$${Math.round(m * 1000)}K`);
export const fmtHt = (inches: number | null) => (inches ? `${Math.floor(inches / 12)}'${inches % 12}"` : '-');
export const ageOn = (bd: string | null, date: string, fallback = 25) => (bd ? round(daysBetween(bd, date) / 365.25, 1) : fallback);
// League year of a date: the new league year starts in mid-March.
export const leagueYear = (isoDate: string) => { const d = toDate(isoDate); const y = d.getUTCFullYear(); return d.getUTCMonth() < 2 || (d.getUTCMonth() === 2 && d.getUTCDate() < 11) ? y - 1 : y; };
