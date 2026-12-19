import { Team, TEAM_LABELS, Actor, Role } from './types';
export const currency = (n: number) => new Intl.NumberFormat('en-UG', { maximumFractionDigits: 0 }).format(n);
export const money = (n: number) => `UGX ${currency(n)}`;
export const number = (n: number, digits = 2) => new Intl.NumberFormat('en-UG', { maximumFractionDigits: digits }).format(n);
export const todayKampala = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const addDays = (date: string, days: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const mondayOf = (date: string) => { const d = new Date(`${date}T12:00:00Z`); return addDays(date, -((d.getUTCDay() + 6) % 7)); };
export const weekDates = (week: string) => Array.from({ length: 6 }, (_, i) => addDays(week, i));
export const prettyDate = (date: string, options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options || { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${date.slice(0, 10)}T12:00:00Z`));
export const weekLabel = (week: string) => `${prettyDate(week, { day: 'numeric', month: 'short' })} – ${prettyDate(addDays(week, 5), { day: 'numeric', month: 'short', year: 'numeric' })}`;
export const hasRole = (actor: Actor, ...roles: Role[]) => roles.some(r => actor.roles.includes(r));
export const teamCrop = (team: Team) => team.startsWith('tea') ? 'tea' : team;
export const teamLabel = (team: Team) => TEAM_LABELS[team];
export function exportCSV(name: string, rows: (string | number | null | undefined)[][]) {
  const escape = (v: unknown) => {
    // Preserve numeric variances for spreadsheets. Guard formula-like text from input fields.
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    let text = String(v ?? '');
    if (/^[=+@-]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const blob = new Blob(['\ufeff' + rows.map(row => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

