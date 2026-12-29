import { getWeek, MIN_WAGE_RATE, rateFor } from '@/lib/domain';
import { number } from '@/lib/format';
import type { EstateState, Team } from '@/lib/types';
import { Stat } from './ui';

export function RegisterRate({ state, team, weekStart, date }: {
  state: EstateState; team: Team; weekStart: string; date: string;
}) {
  const final = getWeek(state, weekStart).final;
  const current = rateFor(state, team, date)?.amount;
  const unit = team === 'tea_pluckers' ? 'per kg' : 'per day';
  const label = team === 'tea_pluckers' ? 'Rate on selected day' : 'Daily rate';
  const format = (amount: number) => 'UGX ' + number(amount, 3);
  if (!final) {
    const value = current === undefined ? 'Not set' : current < MIN_WAGE_RATE ? 'Check rate' : format(current);
    return <Stat label={label} value={value} note={unit + ' · Manager-controlled'}/>;
  }

  // A later correction must never be presented as the basis of locked pay.
  const amounts = new Set<number>();
  for (const row of final.rows) {
    if (row.team !== team) continue;
    const day = row.daily.find(d => d.date === date);
    if (day?.rate != null) amounts.add(day.rate);
  }
  const value = amounts.size > 1 ? 'Mixed rates' : amounts.size ? format([...amounts][0]) : '—';
  const changed = amounts.size === 1 && current !== undefined && !amounts.has(current);
  const note = !amounts.size ? 'No approved rate for this date' : 'Approved ' + unit +
    (changed ? ' · Revised to ' + format(current) + ' after approval' : '');
  return <Stat label={label} value={value} note={note}/>;
}
