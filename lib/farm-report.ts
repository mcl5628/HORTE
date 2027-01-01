import { closure } from './work-calendar';
import { analyticsRange, buildAnalytics } from './analytics';
import { casualClock } from './casual-register';
import { foodReport } from './food';
import { addDays, mondayOf } from './format';
import { hassSummary } from './hass';
import { inputLedger, teaStockBalances, teaStockKey, lowStock } from './tea-inputs';
import type { Actor, EstateState } from './types';

export function reportPeriod(preset: string, today: string, from = '', to = '') {
  const first = today.slice(0, 7) + '-01';
  switch (preset) {
    case 'today':
      from = to = today;
      break;
    case 'week':
      from = mondayOf(today);
      to = today;
      break;
    case 'month':
      from = first;
      to = today;
      break;
    case 'previous':
      to = addDays(first, -1);
      from = to.slice(0, 7) + '-01';
      break;
    case 'custom':
      break;
    default:
      throw new Error('Choose a reporting period.');
  }
  const range = analyticsRange(from, to);
  if (to > today) throw new Error('The report must end on or before today in Uganda.');
  return range;
}

const round = (n: number) => Math.round(n * 1000) / 1000;
function inputReport(state: EstateState, from: string, to: string) {
  const ledger = inputLedger(state);
  const stock = teaStockBalances(ledger, to);
  const rows = stock.map((s) => ({
    product: s.product,
    category: s.category,
    unit: s.unit,
    closing: s.balance,
    low: lowStock(s),
    broughtForward: 0,
    received: 0,
    tea: 0,
    coffee: 0,
    hass: 0,
  }));
  const byKey = new Map(stock.map((s, i) => [s.key, rows[i]]));
  let applications = 0;
  for (const entry of ledger) {
    if (entry.status !== 'approved' || entry.date > to || entry.kind === 'assignment') continue;
    const row = byKey.get(teaStockKey(entry))!;
    if (entry.date < from) {
      row.broughtForward = round(
        row.broughtForward + (entry.kind === 'application' ? -entry.quantity : entry.quantity),
      );
    } else if (entry.kind === 'application') {
      const field = entry.field || 'tea';
      row[field] = round(row[field] + entry.quantity);
      applications++;
    } else row.received = round(row.received + entry.quantity);
  }
  return { rows, applications, low: rows.filter((r) => r.low).length };
}

// Input is the authenticated user's existing visibleState projection. This second
// projection sends only report figures, never the individual records or notes.
export function farmReport(state: EstateState, actor: Actor, from: string, to: string, now = new Date()) {
  const today = casualClock(now).today;
  const period = reportPeriod('custom', today, from, to);
  const inside = (row: { date: string }) => row.date >= from && row.date <= to;
  const common = { ...period, today, generatedAt: now.toISOString() };
  const a = buildAnalytics(state, from, to, now);
  const w = a.workforce;
  if (!actor.roles.some((r) => r === 'director' || r === 'manager' || r === 'clerk')) {
    const team = actor.team;
    if (!team || !actor.roles.includes('supervisor')) throw new Error('This account needs an assigned team.');
    const plucking = team === 'tea_pluckers';
    const daily = a.daily
      .filter((d) => !closure(state, d.date))
      .map((d) => {
        if (plucking)
          return {
            date: d.date,
            present: d.teaPluckers,
            absent: d.teaZeroKg,
            pending: !d.pluckersReported,
            kg: d.pluckersReported
              ? round((state.dailyPluckingReports || []).find((row) => row.date === d.date)?.totalKg || 0)
              : null,
          };
        const counts = d.casualByTeam[team];
        return {
          date: d.date,
          present: counts.present,
          absent: counts.absent,
          pending: counts.unconfirmed > 0,
          kg: null,
        };
      });
    return {
      ...common,
      scope: 'team' as const,
      team,
      daily,
      present: daily.reduce((n, r) => n + r.present, 0),
      absent: daily.reduce((n, r) => n + r.absent, 0),
      kg: plucking ? a.tea.reportedKg : null,
      completed: plucking ? w.completedLeafReports : null,
    };
  }
  const hass = hassSummary(state, from, to);
  const livestock = a.livestock;
  const food = foodReport(state, from, to);
  const inputs = inputReport(state, from, to);
  const pending = (rows: { date: string; status: string }[]) =>
    rows.filter((r) => inside(r) && ['pending', 'returned'].includes(r.status)).length;
  // Keep the general production register separate. The same harvest may also
  // have a crop-specific entry and its quantity must never be added twice.
  const other = new Map<string, { crop: 'tea' | 'coffee' | 'hass'; unit: string; quantity: number }>();
  for (const p of state.production.filter(inside)) {
    const key = JSON.stringify([p.crop, p.unit]);
    const row = other.get(key) || { crop: p.crop, unit: p.unit, quantity: 0 };
    row.quantity = round(row.quantity + p.quantity);
    other.set(key, row);
  }
  const staffIds = new Set(state.people.filter((p) => p.kind === 'staff').map((p) => p.id));
  const staff = { present: 0, absent: 0, leave: 0, official: 0, off: 0, no_work: 0 };
  for (const record of state.attendance)
    if (inside(record) && staffIds.has(record.personId)) staff[record.status]++;
  return {
    ...common,
    scope: 'estate' as const,
    livestock,
    tea: { ...a.tea, pendingDeliveries: a.pending.factoryReceipts, missingReports: a.pending.reports },
    coffee: {
      harvested: a.coffee.harvestedKg,
      dried: a.coffee.driedKg,
      recovery: a.coffee.meanRecoveryPct,
      paired: a.coffee.dryingRecoveryPairs,
    },
    hass: { kg: hass.harvestedKg, rejectedKg:hass.rejectedKg, paidToDirector:a.hass.paidToDirector, pendingPayments:a.hass.pendingPayments, fruits: hass.fruits, crates: hass.crates, batches: hass.harvestBatches },
    production: [...other.values()],
    workforce: {
      sectors: w.sector,
      present: w.presentDays,
      absent: w.absentDays,
      unconfirmed: w.unconfirmedDays,
      rate: w.attendanceRate,
      staff,
      pluckers: w.pluckersWorkedDays,
      zero: w.pluckerZeroDays,
      reports: w.completedLeafReports,
    },
    payroll: {
      final: a.payroll.approvedWeekWages,
      provisional: a.payroll.wagesEarned - a.payroll.approvedWeekWages,
      incomplete: a.payroll.incompleteDailyEntries,
      paid: a.payroll.wagesPaid,
      received: a.payroll.cashReceived,
      returned: a.payroll.cashReturned,
      held: a.payroll.cashBalanceAllWeeks,
    },
    sales: a.sales,
    expenses: a.expenses,
    food: food.rows.map((r) => ({
      name: r.label,
      opening: r.openingKg,
      received: round(r.openingAddedKg + r.restockedKg),
      used: r.usedKg,
      closing: r.closingKg,
    })),
    inputs,
    pending: {
      expenses: a.expenses.awaitingCount,
      livestock: livestock.pending,
      coffee: pending(state.coffeeEntries || []),
      hass: a.pending.hass,
      storeAndTea: pending(state.teaInputEntries || []) + pending(state.feedEntries || []),
      food: food.pendingCount + food.returnedCount,
    },
  };
}
export type FarmReport = ReturnType<typeof farmReport>;
