import type { EstateState, Person } from './types';

export const cleanWorkerName = (name: string) => name.trim().replace(/\s+/g, ' ');
const nameKey = (name: string) => cleanWorkerName(name).normalize('NFC').toLowerCase();

/** Check the entire weekly roster, including recruits being entered together. */
export function recruitmentMatches(
  state: EstateState, week: string, names: string[], excludeId?: string, forwarded: Person[] = [],
) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of names) {
    const key = nameKey(name);
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }
  const existing = state.people.filter(p => p.kind === 'casual' && p.recruitmentWeek === week);
  const matches = [...existing, ...forwarded].filter(p => p.id !== excludeId && seen.has(nameKey(p.name)));
  return { matches, repeated: [...repeated] };
}

export function confirmDistinctWorkers(
  result: ReturnType<typeof recruitmentMatches>, confirmed: unknown,
) {
  if (!result.matches.length && !result.repeated.length) return {};
  if (confirmed !== true)
    throw new Error('Possible duplicate worker name. Check the weekly roster and confirm these are different people.');
  return {
    confirmedDistinct: true,
    matchedWorkerIds: result.matches.map(p => p.id),
    repeatedNames: result.repeated,
  };
}

export function nameCorrectionLocked(state: EstateState, person: Person) {
  return person.kind !== 'casual' || !person.active || !person.recruitmentWeek ||
    state.weeks.some(w => w.weekStart === person.recruitmentWeek && !!w.final) ||
    state.payments.some(p => p.workerId === person.id);
}
