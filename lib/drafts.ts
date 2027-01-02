import { sectorNames, planStatus } from './weekly-plans';
import type { Actor, EstateState, StoreSection, Team } from './types';
import { addDays, prettyDate, weekDates, weekLabel } from './format';
import { calculatePayroll, deliveryFieldKg, requisitionsForWeek, daysAfterPayroll } from './domain';
import { FOOD_KIND_LABELS, FOOD_LABELS } from './food';
import { feedTitle } from './feed';
import { movements, products, livestockFinanceTab } from './livestock';
import { currentWorkWeek, workWeekOf } from './work-weeks';

export type DraftKind = 'plan' | 'morning' | 'food' | 'coffee' | 'hass' | 'tea-input' | 'feed' | 'livestock' | 'expense' | 'requisition' | 'payroll' | 'leaf' | 'receipt';
export interface DraftTarget {
  storeSection?: StoreSection;
  weekStart?: string; date?: string; recordId?: string; registerSection?: Team | 'staff';
  payrollTab?: 'forecast' | 'weekly' | 'payments' | 'cash';
}
export interface DraftItem {
  id: string; sourceId?: string; kind: DraftKind; weekStart: string; date?: string;
  title: string; detail: string; status: string; amount?: number; quantityKg?: number;
  view: 'plans' | 'coffee' | 'hass' | 'tea-inputs' | 'inputs' | 'livestock' | 'production' | 'expenses' | 'payroll' | 'register' | 'tea'; target: DraftTarget;
}
export const DRAFT_KIND_LABELS: Record<DraftKind, string> = {
  plan:'Worker allocation', morning: 'Plucker morning attendance', food: 'Food records', coffee: 'Coffee records', hass: 'Hass operations', 'tea-input': 'Crop inputs', feed: 'Poultry feed', expense: 'Expenses', requisition: 'Pay requisitions',
  livestock: 'Livestock', payroll: 'Weekly payroll', leaf: 'Leaf reports', receipt: 'Factory receipts',
};

/** A read-only index of original-week work. Rollover never rewrites, approves or deletes records. */
export function previousWeekDrafts(state: EstateState, actor: Actor, now = new Date()): DraftItem[] {
  if (!actor.roles.some(role => role === 'clerk' || role === 'manager' || role === 'director')) return [];
  const current = currentWorkWeek(now), drafts: DraftItem[] = [];
  const oldDate = (date: string) => workWeekOf(date) < current;
  const add = (item: DraftItem) => { if (item.weekStart < current) drafts.push(item); };

  for (const plan of state.weeklyPlans || []) {
    const {id,sector,draft,weekStart}=plan;
    if (actor.roles.includes('manager') && plan.workDate && draft?.submitted && !draft.returned) add({date:plan.workDate,id:'plan:'+id,sourceId:id,kind:'plan',weekStart,title:sectorNames[sector],
      detail:draft.supervisor+' · '+draft.reference,status:planStatus(plan),view:'plans',target:{weekStart,recordId:id}});
  }
  for (const entry of state.hassTransactions ?? []) {
    if (entry.status!=='pending' || !oldDate(entry.date)) continue;
    const weekStart=workWeekOf(entry.date);
    add({id:'hass-sales:'+entry.id,sourceId:entry.id,kind:'hass',weekStart,date:entry.date,
      title:[entry.hassInvoice?'Hass sale':'Hass payment',entry.buyer].join(' · '),
      detail:['Director',entry.reference].filter(Boolean).join(' · '),status:'Awaiting approval',amount:entry.amount,
      view:'production',target:{weekStart,date:entry.date,recordId:entry.id}});
  }
  for (const entry of state.coffeeTransactions ?? []) {
    if (entry.status !== 'pending' || !oldDate(entry.date)) continue;
    const weekStart=workWeekOf(entry.date);
    const label=entry.kind==='handover'?'Coffee handover':entry.coffeeInvoice?'Coffee sale':'Coffee payment';
    add({id:'coffee-sales:'+entry.id,sourceId:entry.id,kind:'coffee',weekStart,date:entry.date,
      title:[label,entry.buyer].filter(Boolean).join(' · '),
      detail:[entry.managerName || 'Director',entry.reference,entry.note].filter(Boolean).join(' · '),
      status:'Awaiting approval',amount:entry.amount,view:'production',target:{weekStart,date:entry.date,recordId:entry.id}});
  }
  for (const entry of state.livestockEntries ?? []) {
    if (entry.status !== 'pending' || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    const reviewer = entry.kind === 'handover' || entry.kind === 'reversal' ? 'Director' : entry.managerName || 'Manager';
    const animal = entry.animalLabel || [entry.profile?.code, entry.profile?.name].filter(Boolean).join(' ');
    add({ id: 'livestock:' + entry.id, sourceId: entry.id, kind: 'livestock', weekStart, date: entry.date,
      title: [movements[entry.kind], entry.product && products[entry.product], animal, entry.buyer].filter(Boolean).join(' · '),
      detail: [reviewer + ' review', entry.recordedName, entry.reference || entry.bookLine, entry.note].filter(Boolean).join(' · '),
      status: 'Awaiting approval', amount: entry.amount || entry.total || entry.refundTotal,
      view: livestockFinanceTab(entry.kind) ? 'production' : 'livestock', target: { weekStart, date: entry.date, recordId: entry.id } });
  }
  for (const entry of state.feedEntries ?? []) {
    if (!['pending', 'returned'].includes(entry.status) || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    add({ id: 'feed:' + entry.id, sourceId: entry.id, kind: 'feed', weekStart, date: entry.date,
      title: [feedTitle(entry), entry.reference].filter(Boolean).join(' · '),
      detail: entry.reviewNote || entry.lines.map(line => line.product).join(', '), amount: entry.total,
      status: entry.status === 'returned' ? 'Needs correction' : 'Awaiting approval',
      view: 'inputs', target: { weekStart, date: entry.date, recordId: entry.id } });
  }
  for (const entry of state.foodEntries || []) {
    if (!['pending', 'returned'].includes(entry.status) || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    add({ id: `food:${entry.id}`, sourceId: entry.id, kind: 'food', weekStart, date: entry.date,
      title: `${FOOD_LABELS[entry.item]} · ${FOOD_KIND_LABELS[entry.kind]}`,
      detail: entry.status === 'returned' ? entry.reviewNote || 'Correct the source details and resubmit in this original week.' : 'Retained for independent manager approval. This unapproved entry does not change available stock.',
      status: entry.status === 'returned' ? 'Needs correction' : 'Awaiting approval', quantityKg: entry.quantityKg,
      view: 'inputs', target: { storeSection: 'foods', weekStart, date: entry.date, recordId: entry.id } });
  }
  for (const report of state.foodDailyReports || []) {
    if (!['pending', 'returned'].includes(report.status) || !oldDate(report.date)) continue;
    const weekStart = workWeekOf(report.date);
    add({ id: `food-report:${report.id}`, sourceId: report.id, kind: 'food', weekStart, date: report.date,
      title: `Daily food issue report · ${prettyDate(report.date)}`,
      detail: report.status === 'returned' ? report.reviewNote || 'Correct this original report and resubmit.' : 'Awaiting manager approval of the original dated beans, posho and salt quantities. No stock has been deducted.',
      status: report.status === 'returned' ? 'Needs correction' : 'Awaiting approval', view: 'inputs', target: { storeSection: 'foods', weekStart, date: report.date, recordId: report.id } });
  }
  for (const entry of state.coffeeEntries || []) {
    if (!['pending','returned'].includes(entry.status) || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    add({ id: `coffee:${entry.id}`, sourceId: entry.id, kind: 'coffee', weekStart, date: entry.date,
      title: `Coffee ${entry.kind} · ${entry.item}`,
      detail: entry.status === 'returned' ? entry.reviewNote || 'Correct this coffee entry in its original week.' : 'Retained for independent manager approval. Pending quantities are excluded from approved coffee reports.',
      status: entry.status === 'returned' ? 'Needs correction' : 'Awaiting approval', quantityKg: entry.unit === 'kg' ? entry.quantity : undefined,
      view: 'coffee', target: {weekStart,date:entry.date,recordId:entry.id} });
  }
  for (const entry of state.hassEntries || []) {
    if (!['pending', 'returned'].includes(entry.status) || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    add({ id: `hass:${entry.id}`, sourceId: entry.id, kind: 'hass', weekStart, date: entry.date,
      title: `Hass ${entry.kind} · ${entry.item}`,
      detail: entry.status === 'returned' ? entry.reviewNote || 'Correct this Hass record in its original week.' : 'Awaiting separate manager approval. Unapproved Hass inputs and harvests are excluded from totals.',
      status: entry.status === 'returned' ? 'Needs correction' : 'Awaiting approval', quantityKg: entry.unit === 'kg' ? entry.quantity : undefined,
      view: 'hass', target: { weekStart, date: entry.date, recordId: entry.id } });
  }
  for (const entry of state.teaInputEntries || []) {
    if (!['pending', 'returned'].includes(entry.status) || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    add({ id: `tea-input:${entry.id}`, sourceId: entry.id, kind: 'tea-input', weekStart, date: entry.date,
      title: `Input ${entry.kind} · ${entry.product}`,
      detail: entry.status === 'returned' ? entry.reviewNote || 'Correct this input record in its original week.' : 'Waiting for manager approval. Pending stock receipts and field applications do not affect the approved store balance.',
      status: entry.status === 'returned' ? 'Needs correction' : 'Awaiting approval', quantityKg: entry.unit === 'kg' ? entry.quantity : undefined,
      view: entry.kind === 'application' ? 'tea-inputs' : 'inputs', target: { weekStart, date: entry.date, recordId: entry.id } });
  }
  for (const entry of state.expenses) {
    if (entry.approvedAt || !oldDate(entry.date)) continue;
    const weekStart = workWeekOf(entry.date);
    add({ id: `expense:${entry.id}`, sourceId: entry.id, kind: 'expense', weekStart, date: entry.date,
      title: entry.description, detail: `${entry.supplier} · ${entry.reference || 'Source reference needs review'}. Complete the original expense before including it in funding.`,
      status: 'Awaiting approval', amount: entry.amount, view: 'expenses', target: { weekStart, date: entry.date, recordId: entry.id } });
  }
  for (const week of state.weeks) {
    if(week.weekStart>=current)continue;
    for(const request of requisitionsForWeek(week)) {
      if(request.cancelledAt||request.returnedAt||request.directorSubmittedAt)continue;
      add({id:`requisition:${request.id}`,sourceId:request.id,kind:'requisition',weekStart:week.weekStart,
        date:request.cutoffDate||addDays(week.weekStart,4),title:`Pay requisition · ${weekLabel(week.weekStart)}`,
        detail:request.paymentDate ? 'The noon deadline passed before release. Return this request with a reason to keep the history.' : request.approvedAt?'Approved by the manager but not yet submitted to the director. The frozen document can still be submitted.':'Awaiting independent manager approval; the original amount and selected invoices remain frozen. An obsolete earlier draft may be closed with a recorded reason.',
        status:request.paymentDate ? 'Expired' : request.approvedAt?'Awaiting director submission':'Awaiting approval',amount:request.total,view:'payroll',target:{weekStart:week.weekStart,payrollTab:'forecast',recordId:request.id}});
    }
  }

  // Discover weeks from actual worker records, not every date since installation.
  const casualIds = new Set(state.people.filter(person => person.kind === 'casual').map(person => person.id));
  const weeks = new Set<string>();
  for (const person of state.people) if (person.kind === 'casual' && person.recruitmentWeek) weeks.add(person.recruitmentWeek);
  for (const entry of state.attendance) if (casualIds.has(entry.personId) && weekDates(workWeekOf(entry.date)).includes(entry.date)) weeks.add(workWeekOf(entry.date));
  for (const entry of state.weighings) if (casualIds.has(entry.workerId)) weeks.add(workWeekOf(entry.date));
  for (const week of state.weeks) if (week.finalHistory.length) weeks.add(week.weekStart);
  for (const weekStart of weeks) {
    const week = state.weeks.find(entry => entry.weekStart === weekStart);
    if (weekStart >= current || week?.final) continue;
    let amount: number | undefined;
    let detail = 'Review the original week’s work and complete its final payroll. The current week has its own wages and cash.';
    try {
      const rows = calculatePayroll(state, weekStart);
      amount = rows.reduce((total, row) => total + row.gross, 0);
      const missing = rows.reduce((total, row) => total + row.missingDays + row.missingRates, 0);
      if (missing) detail = `${missing} work or rate entries need review before this original week’s payroll can be approved.`;
    } catch (error) {
      // An earlier bad source record belongs to this draft; it must not break current-week alerts.
      detail = `Review this original week’s source records: ${error instanceof Error ? error.message : 'The payroll could not be calculated.'}`;
    }
    if (!week?.requisition && !week?.forecasts.length) detail += ' Earlier-week wages remain attached to their original period; new funding requests are prepared in the current working week.';
    add({ id: `payroll:${weekStart}`, kind: 'payroll', weekStart, title: `Weekly payroll · ${weekLabel(weekStart)}`,
      detail, status: 'Needs completion', amount, view: 'payroll', target: { weekStart, payrollTab: 'weekly' } });
  }

  // An unfinished morning report is a historical draft only when the clerk
  // actually saved morning marks. It never migrates into current-week food.
  const morningDates = new Set((state.morningPluckerMarks || []).map(mark => mark.date).filter(oldDate));
  for (const date of morningDates) {
    if ((state.morningPluckerReports || []).some(report => report.date === date)) continue;
    const weekStart = workWeekOf(date);
    const count = (state.morningPluckerMarks || []).filter(mark => mark.date === date && mark.present).length;
    add({ id: `morning:${date}`, kind: 'morning', weekStart, date,
      title: `Pluckers' morning attendance · ${prettyDate(date)}`,
      detail: `${count} saved check-ins. The 10:00 AM cutoff has passed; the clerk can create only a frozen report from those earlier marks. No retroactive check-in is permitted.`,
      status: 'Morning report needed', view: 'register', target: { weekStart, date, registerSection: 'tea_pluckers', recordId: `morning:${date}` } });
  }
  const leafDates = new Set<string>();
  const closedDays = daysAfterPayroll(state);
  for (const person of state.people) {
    if (person.kind !== 'casual' || person.team !== 'tea_pluckers' || !person.active || !person.recruitmentWeek || person.recruitmentWeek >= current || !state.weeklyPluckerStart) continue;
    if (state.weeks.find(week => week.weekStart === person.recruitmentWeek)?.final) continue;
    for (const date of weekDates(person.recruitmentWeek)) if (!closedDays.has(date) && date >= (person.recruitedOn || person.recruitmentWeek)) leafDates.add(date);
  }
  for (const date of leafDates) {
    if ((state.dailyPluckingReports || []).some(report => report.date === date) || state.deliveries.some(delivery => delivery.date === date)) continue;
    const weekStart = workWeekOf(date);
    const quantityKg = Math.round(state.weighings.filter(entry => entry.date === date).reduce((total, entry) => total + entry.kg * 1000, 0)) / 1000;
    add({ id: `leaf:${date}`, kind: 'leaf', weekStart, date, title: `Daily leaf report · ${prettyDate(date)}`,
      detail: 'Complete the original plucker kilograms and create that date’s final report. These entries do not belong to the current work week.',
      status: 'Needs completion', quantityKg, view: 'register', target: { weekStart, date, registerSection: 'tea_pluckers' } });
  }
  for (const delivery of state.deliveries) {
    if (!oldDate(delivery.date)) continue;
    const matched = state.receipts.reduce((total, receipt) => total + receipt.coverage.filter(coverage => coverage.deliveryId === delivery.id).reduce((sum, coverage) => sum + coverage.fieldKg, 0), 0);
    const remaining = Math.round((deliveryFieldKg(delivery) - matched) * 1000) / 1000;
    if (remaining <= 0) continue;
    const weekStart = workWeekOf(delivery.date);
    add({ id: `receipt:${delivery.id}`, sourceId: delivery.id, kind: 'receipt', weekStart, date: delivery.date,
      title: `Factory receipt · ${delivery.code}`, detail: 'Enter the returned receipt against this original delivery. Unmatched weight remains pending, never a confirmed loss.',
      status: 'Awaiting receipt', quantityKg: remaining, view: 'tea', target: { weekStart, date: delivery.date, recordId: delivery.id } });
  }
  return drafts.sort((a, b) => a.weekStart.localeCompare(b.weekStart) || (a.date || a.weekStart).localeCompare(b.date || b.weekStart) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
