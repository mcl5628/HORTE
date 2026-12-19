import { number, prettyDate } from './format';
import { TEAMS, TEAM_LABELS, type PayrollSupplement, type RequisitionSnapshot } from './types';

function sumQuantities(values: number[]) {
  return values.reduce((total, value) => total + Math.round(value * 1000), 0) / 1000;
}

export function supplementFigures(basis: PayrollSupplement) {
  const leafChange = basis.actualLeaf - basis.plannedLeaf;
  const casualChange = basis.approved - basis.planned - leafChange;
  const kgChange = Math.round((basis.actualKg - basis.plannedKg) * 1000) / 1000;
  const percent = basis.plannedKg ? ' (' + (kgChange > 0 ? '+' : '') + number(kgChange * 100 / basis.plannedKg, 1) + '%)' : '';
  const leaf = number(basis.plannedKg, 3) + ' kg planned · ' + number(basis.actualKg, 3) + ' kg weighed' + percent;
  const rows: [string, number][] = [
    ['Original wage plan', basis.planned],
    [leafChange < 0 ? 'Plucking wage savings' : 'Additional plucking wages', Math.abs(leafChange)],
    [casualChange < 0 ? 'Casual wage savings' : 'Additional casual wages', Math.abs(casualChange)],
    ['Approved payroll', basis.approved],
    ['Already paid to workers', basis.paid],
    ['Wage cash on hand', basis.cash],
    ['Wages in Mobile Money', basis.mobile],
    ['Transfers awaiting confirmation', basis.pending],
    ['Already requested and still to send', basis.outstanding],
  ];
  return { leaf, rows };
}

// Only wage lines describe the work being funded. Attendance covers the whole
// week through the cutoff, including work funded by an earlier requisition.
export function summarizeRequisition(report: RequisitionSnapshot) {
  const lines = report.wageLines ?? [];
  const teams = TEAMS.map((team) => {
    const claims = lines.filter((line) => line.team === team);
    const rates = new Set(claims.map((line) => line.rate));
    const unit = team === 'tea_pluckers' ? 'kg' : 'day';
    return {
      team,
      workers: new Set(claims.map((line) => line.workerId)).size,
      quantity: sumQuantities(claims.map((line) => line.quantity)),
      unit,
      rate: !claims.length ? '—' : rates.size === 1 ? number(claims[0].rate, 3) + ' / ' + unit : 'Multiple',
      // Each worker's daily wage was already rounded to whole shillings.
      wages: claims.reduce((sum, line) => sum + line.amount, 0),
    };
  });
  const casualDays = teams.reduce((total, t) => total + (t.unit === 'day' ? t.quantity : 0), 0);
  const fieldKg = teams.find((t) => t.team === 'tea_pluckers')!.quantity;

  const casuals = report.days.filter((day) => day.team !== 'tea_pluckers');
  const leaf = report.days.filter((day) => day.team === 'tea_pluckers' && day.status !== 'estimate_day');
  const present = casuals.reduce((sum, day) => sum + (day.present ?? 0), 0);
  const absent = casuals.reduce((sum, day) => sum + (day.absent ?? 0), 0);
  const unconfirmed = casuals.reduce((sum, day) => sum + (day.absent === null ? day.eligible - (day.present ?? 0) : 0), 0);
  const pending = leaf.some((day) => day.kg === null);
  const recorded = sumQuantities(leaf.map((day) => day.kg ?? 0));
  const attendance = [
    'Casual days · ' + number(present) + ' present, ' + number(absent) + ' absent' +
      (unconfirmed ? ', ' + number(unconfirmed) + ' unconfirmed at preparation' : ''),
    'Plucker days · ' +
      number(leaf.reduce((sum, day) => sum + (day.present ?? 0), 0)) +
      ' present, ' +
      number(leaf.reduce((sum, day) => sum + (day.absent ?? 0), 0)) +
      ' with no leaf',
    number(recorded, 3) + ' kg recorded' + (pending ? ' (reports pending)' : ''),
  ].join('  |  ');
  const staff = (['present', 'absent', 'leave', 'official', 'off', 'unmarked'] as const)
    .map((key) => number(report.staff.reduce((sum, day) => sum + day[key], 0)) + ' ' + key)
    .join(', ');

  const estimates = report.paymentDate ? [
    ...report.casualEstimates.map(e => ({
      label: TEAM_LABELS[e.team], date: prettyDate(report.paymentDate!), quantity: number(e.registered) + (e.registered === 1 ? ' worker' : ' workers'),
      rate: number(e.rate, 3) + ' / day', amount: e.amount,
    })),
    ...report.leafEstimates.map(e => ({
      label: e.date === report.paymentDate ? 'Payment day leaf' : 'Request day leaf',
      date: prettyDate(e.date), quantity: number(e.kg, 3) + ' kg',
      rate: e.rate === null ? '—' : number(e.rate, 3) + ' / kg', amount: e.amount,
    })),
  ] : [];
  const funding: [string, number][] = [];
  if (estimates.length) funding.push(
    ['Recorded wages', report.actualCasual + report.actualLeaf],
    ['Estimated casual wages', report.estimatedCasual],
    ['Estimated plucking wages', report.estimatedLeaf],
  );
  funding.push(
    ['Total wages', report.wages],
    ['Unreserved payroll cash', report.wageCashHeld],
    ['Wage funding needed', report.wageRequest],
    ['Approved unpaid expenses', report.expenseTotal],
  );

  return {
    teams,
    estimates,
    workers: new Set(lines.map((line) => line.workerId)).size,
    casualDays,
    fieldKg,
    attendance,
    staff,
    funding,
  };
}

export function workLabel(row: ReturnType<typeof summarizeRequisition>['teams'][number]) {
  return number(row.quantity, 3) + ' ' + (row.unit === 'day' && row.quantity !== 1 ? 'days' : row.unit);
}
