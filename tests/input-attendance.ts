import type { EstateState } from '../lib/types';
import type { DailyTeam } from '../lib/casual-register';

export function withFieldWorkers(state: EstateState, team: DailyTeam, ...dates: string[]) {
  const personId = 'worker-' + team;
  if (!state.people.some(p => p.id === personId))
    state.people.push({ id: personId, workerNo: personId, name: team, kind: 'casual', team, active: true });
  for (const date of dates) {
    const id = personId + '-' + date;
    if (!state.attendance.some(row => row.id === id))
      state.attendance.push({ id, personId, date, team, status: 'present', source: 'Weekly casual register' });
  }
  return state;
}
