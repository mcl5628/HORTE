import { stockEntries } from './livestock-ledger';
import type { LivestockEntry } from './livestock';
import { animalRegister, eggIntervals, productive, type Species, type Session } from './animals';
import { addDays } from './format';

type Sessions = Partial<Record<Session, LivestockEntry>>;
export function sessionIndex(entries: LivestockEntry[]) {
  const byDay = new Map<string, Sessions>();
  for (const e of stockEntries(entries)) {
    if (!e.session || e.status === 'rejected') continue;
    const key = e.date + '/' + e.animalId;
    const row = byDay.get(key) || {};
    row[e.session] = e;
    byDay.set(key, row);
  }
  return (date: string, id: string): Sessions => byDay.get(date + '/' + id) || {};
}
export function approvedValue(e?: LivestockEntry) {
  return e?.status === 'approved' && !e.departureId ? e.quantity! : null;
}
export function dayTotal(row: Sessions, species: Species) {
  if (species === 'birds') {
    if (row.daily) return approvedValue(row.daily);
    const counts = eggIntervals.map(s => approvedValue(row[s])).filter(n => n !== null);
    return counts.length ? counts.reduce((sum, count) => sum + count, 0) : null;
  }
  const am = approvedValue(row.morning), pm = approvedValue(row.evening);
  if (row.evening?.departureId && row.evening.status === 'approved') return am;
  return am == null || pm == null ? null : Math.round((am + pm) * 1000) / 1000;
}
export function curveData(entries: LivestockEntry[], species: Species, start: string, end: string) {
  const sessions = sessionIndex(entries);
  // Trends need comparable days, but the register credits each approved session immediately.
  const periodTotals = new Map<string, { quantity: number; partialDays: number }>();
  const roster = animalRegister(entries).filter(a => a.species === species);
  const rows: {date: string; values: Record<string, number | null>; herd: number | null}[] = [];
  // Rebuild the roster only on days with a change. Current classifications
  // must never retroactively change which cows were expected to produce.
  const changes = new Set(entries.filter(e => e.status === 'approved' &&
    (e.kind === 'change' || e.product === species)).map(e => e.date));
  let active: string[] = [];
  const producers = new Set<string>();
  for (let date = start; date <= end && rows.length < 366; date = addDays(date,1)) {
    if (date === start || changes.has(date)) active = animalRegister(entries,date)
      .filter(a => a.species === species && a.count && productive(a.stage)).map(a => a.id);
    const expected = new Set(active);
    const values: Record<string, number | null> = {};
    let total = 0;
    let complete = true;
    for (const a of roster) {
      const session = sessions(date,a.id);
      const value = dayTotal(session,species);
      if (Object.keys(session).length) expected.add(a.id);
      if (!expected.has(a.id)) continue;
      producers.add(a.id);
      values[a.id] = value;
      const recorded = value ?? (species === 'cattle'
        ? approvedValue(session.morning) ?? approvedValue(session.evening) : null);
      if (recorded !== null) {
        const stats = periodTotals.get(a.id) ?? { quantity: 0, partialDays: 0 };
        stats.quantity = Math.round((stats.quantity + recorded) * 1000) / 1000;
        if (value === null) stats.partialDays++;
        periodTotals.set(a.id, stats);
      }
      if (value === null) complete = false;
      else total += value;
    }
    rows.push({date, values, herd: expected.size && complete ? Math.round(total * 1000) / 1000 : null});
  }
  return { rows, producers: roster.filter(a => producers.has(a.id)), periodTotals };
}
export function trend(values: (number | null)[]) {
  const complete = values.filter((v): v is number => v != null);
  const lastIndex = values.findLastIndex(v => v != null);
  const last = values[lastIndex] ?? null;
  const previous = values[lastIndex - 1];
  const delta = last == null || previous == null ? null : Math.round((last - previous) * 1000) / 1000;
  const sum = complete.reduce((n,v) => n + v, 0);
  const prior = values.slice(Math.max(0,lastIndex - 7),lastIndex);
  const baseline = prior.length === 7 && prior.every(v => v != null) ? prior.reduce<number>((n,v) => n + (v || 0),0) / 7 : null;
  return { lastIndex, last, delta, count: complete.length, sum, mean: complete.length ? sum / complete.length : null,
    falling: last != null && baseline != null && baseline > 0 && last <= baseline * 0.8 };
}
