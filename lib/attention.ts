import { crewAvailability, crewCount, currentAllocation } from './plan-crews';
import { planClosure, sectorNames } from './weekly-plans';
import { activeRecipient, DIRECT_TRANSFER, mobileWages, receivesTransfer, totalSent } from './mobile-money';
import { closure, calendarSchedule } from './work-calendar';
import type { Actor, EstateState, StoreSection, Team } from './types';
import { ATTENDANCE_CUTOFF, casualClock, currentPerson, isDailyTeam, recruitmentOpen } from './casual-register';
import { addDays, mondayOf, money, prettyDate, weekDates } from './format';
import { payrollSupplement, transferRoom, canApproveExpense, canRecordWorkerPayment, deliveryFieldKg, paymentRegister, requisitionsForWeek, requisitionWindow, requisitionExpired, payrollEndDate, availableRequisitionExpenses } from './domain';
import { canApproveFood, canRecordFood, FOOD_ITEMS, FOOD_LABELS } from './food';
import { foodStockAlerts } from './food-stock';
import { canApproveFoodDailyReport, hasOtherIssue } from './food-daily-report';
import { coffeeCanRecord, coffeeCanApprove } from './coffee';
import { hassCanRecord, hassCanApprove } from './hass';
import { canReview, custodyIssues, livestockFinanceTab } from './livestock';
import { feedForecast, feedingBatches, feedingTaken, feedTitle } from './feed';
import { teaCanApprove, teaCanRecord, estateStock, lowStock } from './tea-inputs';
import { morningPluckerReport, morningPluckerRoster, PLUCKER_MORNING_CUTOFF } from './morning-pluckers';

export interface AttentionTarget { productionTab?: 'Livestock sales' | 'Handovers' | 'Crop sales'; storeSection?: StoreSection; weekStart?: string; date?: string; recordId?: string; registerSection?: Team | 'staff'; payrollTab?: 'transfers' | 'reconciliation' | 'forecast' | 'weekly' | 'payments' | 'cash'; }
export interface AttentionItem {
  id: string;
  title: string;
  detail: string;
  view: 'plans' | 'register' | 'recruitment' | 'tea' | 'tea-inputs' | 'inputs' | 'coffee' | 'hass' | 'livestock' | 'production' | 'expenses' | 'payroll' | 'drafts';
  actionLabel: string;
  count: number;
  /** Stable identities of the individual records represented by a grouped alert. */
  recordIds?: string[];
  severity: 'info' | 'warning' | 'urgent';
  target?: AttentionTarget;
  /** An established estate deadline, never an invented approval time. */
  dueAt?: string;
  /** Time-gated activities disappear when they can no longer be performed. */
  expiresAt?: string;
  floating?: boolean;
}

const instant = (date: string, time: string) => new Date(`${date}T${time}:00+03:00`).toISOString();
const priority = { urgent: 0, warning: 1, info: 2 };
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function group(recordIds: string[]) {
  return { count: recordIds.length, recordIds };
}

function records(entries: { id: string }[]) {
  return group(entries.map(entry => entry.id));
}

/** A read-only projection. Showing or dismissing an alert never changes an estate record. */
export function buildAttention(state: EstateState, actor: Actor, now = new Date()): AttentionItem[] {
  const clock = casualClock(now), today = clock.today, week = mondayOf(today);
  const nextWeekAt = instant(addDays(week, 7), '00:00');
  const belongsToWeek = (date: string) => date >= week && date <= today;
  const foodWarnings = foodStockAlerts(state, today).filter(stock => stock.level === 'low' || stock.level === 'critical');
  const stockItems: AttentionItem[] = foodWarnings.map(stock => {
    const pendingCurrent = (state.foodEntries || []).some(entry => entry.item === stock.item && entry.kind !== 'usage' && entry.status === 'pending' && belongsToWeek(entry.date));
    const detail = stock.dailyNeedKg > 0
      ? `${stock.balanceKg.toFixed(3)} kg available; approximately ${stock.daysCover?.toFixed(1)} feeding days left. Reorder threshold ${stock.reorderAtKg.toFixed(3)} kg (three days). ${pendingCurrent ? 'Incoming stock recorded this week still awaits approval.' : 'Only approved restocks count as available stock.'}`
      : `Approved stock is empty. ${pendingCurrent ? 'Incoming stock recorded this week still awaits approval.' : 'Record and approve a restock before further usage.'}`;
    return { id: `${stock.balanceKg <= 0 ? 'food-empty' : 'food-low'}:${stock.item}`, title: stock.balanceKg <= 0 ? `${stock.label} stock is empty` : `${stock.label} needs restocking`, detail,
      view: 'inputs', target: { storeSection: 'foods' }, actionLabel: 'Open food stock', count: 1, severity: stock.level === 'critical' ? 'urgent' : 'warning' };
  });
  const teaStockItems: AttentionItem[] = estateStock(state, today)
    .filter(lowStock)
    .map<AttentionItem>(stock => ({ id: `tea-low:${encodeURIComponent(stock.key)}`, title: `${stock.product} needs restocking`,
      detail: `${stock.balance.toFixed(3)} ${stock.unit} approved stock remaining; reorder threshold ${stock.reorderAt.toFixed(3)} ${stock.unit}. Pending deliveries do not count until approved.`,
      view: 'inputs', actionLabel: 'Open Store', count: 1, severity: 'warning' }));
  const isClerk = actor.roles.includes('clerk'), isManager = actor.roles.includes('manager');
  const mobile: AttentionItem[] = [];
  for (const plan of state.weeklyPlans || []) {
    const {draft,approved,progress,weekStart,sector,id,workDate}=plan;
    if (!workDate || workDate>today) continue;
    const open=workDate===today && !planClosure(state,sector,today);
    const review=isManager && draft?.submitted && !draft.returned;
    const returned=isClerk && open && draft?.returned;
    if (isClerk && open && approved) {
      const daily=approved.tasks.filter(t=>t.date===today);
      if (daily.length && !closure(state,today)) {
        const {confirmed,present}=crewAvailability(state,week,sector,today,today,now);
        const assigned=crewCount(daily,currentAllocation(plan,today)?.assignments);
        if (confirmed && present!==null && present!==assigned) mobile.push({
          id:'allocation:'+id,title:sectorNames[sector]+' · Check crew allocation',
          detail:assigned+' allocated · '+present+' present today. Check the supervisor’s revised split.',
          view:'plans',target:{weekStart,recordId:id},actionLabel:'Review crews',severity:'warning',
          ...group([id+':'+today+':'+assigned+':'+present]),expiresAt:instant(addDays(today,1),'00:00'),
        });
      }
    }
    const due=isClerk && open && approved?.tasks.filter(t=>t.date===today && !progress.some(p=>p.taskId===t.id));
    if (review || returned || (due && due.length)) mobile.push({
      id:'plan:'+id,title:sectorNames[sector]+' · '+(review?'Allocation awaiting approval':returned?'Allocation returned':'Progress due'),
      detail:prettyDate(workDate)+' · '+(review?draft!.supervisor:returned?draft!.feedback!:'Record the supervisor’s daily results.'),
      view:'plans',target:{weekStart,recordId:id},actionLabel:'Open allocation',severity:'warning',
      ...(!review && {expiresAt:instant(addDays(today,1),'00:00')}),
      ...group([id+':'+plan.version]),
    });
  }
  for (const entry of state.feedEntries ?? []) {
    if (!belongsToWeek(entry.date)) continue;
    if (!(isManager && entry.status === 'pending') && !(isClerk && entry.status === 'returned')) continue;
    mobile.push({
      id: 'feed-review:' + entry.version, title: entry.status === 'returned' ? 'Feed record needs correction' : 'Feed awaiting approval',
      detail: [feedTitle(entry), prettyDate(entry.date), entry.reference, entry.reviewNote || entry.lines.map(l => l.product).join(', ')].filter(Boolean).join(' · '),
      view: 'inputs', actionLabel: 'Review feed', count: 1, severity: 'warning', expiresAt: nextWeekAt,
      target: { weekStart: week, date: entry.date, recordId: entry.id },
    });
  }
  // Stock and custody warnings remain active independently of the source week.
  const forecast = feedForecast(state, today);
  if (isClerk || isManager) {
    const missing = feedingBatches(state, today).filter(b => !b.plan);
    if (missing.length) mobile.push({ id: 'feed-rations', title: 'Poultry rations needed',
      detail: missing.map(b => b.label).join(', ') + ' · The manager sets daily grams and sessions in Store.',
      view: 'inputs', actionLabel: 'Open poultry feed', count: missing.length, severity: 'warning', target: { recordId: 'feed_stock' } });
    const yesterday = addDays(today, -1);
    const missed = feedingBatches(state, yesterday).flatMap(b => b.sessions
      .filter(s => !feedingTaken(state, yesterday, b.id, s.session)).map(s => b.label + ' · ' + s.session));
    if (missed.length) mobile.push({ id: 'feed-missed:' + yesterday, title: 'Missing poultry feeding records',
      detail: prettyDate(yesterday) + ' · ' + missed.join(', '), view: 'inputs', actionLabel: 'Check feeding',
      count: missed.length, severity: 'warning', target: { recordId: 'feed_day_' + yesterday } });
    if (forecast.some(s => s.physicalKg > 0) && today >= addDays(week, 5) &&
        !state.feedEntries?.some(e => e.kind === 'count' && e.status !== 'cancelled' && belongsToWeek(e.date)))
      mobile.push({ id: 'feed-count:' + week, title: 'Weekly poultry feed count due',
        detail: 'Compare physical stock with the Store balance, including expired feed.', view: 'inputs',
        actionLabel: 'Check stock', count: 1, severity: 'warning', target: { recordId: 'feed_stock' } });
  }
  for (const stock of forecast) {
    if (!stock.low && !stock.expiredKg && !stock.expiringKg) continue;
    const detail = [stock.availableKg + ' kg available'];
    if (stock.days != null) detail.push(stock.days.toFixed(1) + ' days at the planned ration');
    if (stock.low) detail.push('Reorder feed');
    if (stock.expiredKg) detail.push(stock.expiredKg + ' kg expired');
    if (stock.expiringKg) detail.push(stock.expiringKg + ' kg expiring within 30 days');
    mobile.push({ id: 'feed-stock:' + stock.key, title: stock.product + ' needs attention', detail: detail.join(' · '),
      view: 'inputs', actionLabel: 'Open poultry feed', count: 1, severity: stock.expiredKg ? 'urgent' : 'warning', target: { recordId: 'feed_stock' } });
  }
  if (actor.roles.includes('director') && state.livestockEntries?.length) {
    const { funds, pending } = custodyIssues(state);
    if (funds.length || pending.length) mobile.push({
      id: 'livestock-custody', title: 'Inactive manager has unresolved livestock proceeds',
      detail: 'Verify funds and outstanding buyer receipts in Handovers.', view: 'production', target: {productionTab:'Handovers'},
      actionLabel: 'Resolve proceeds', severity: 'urgent',
      ...group([...funds.map(([id]) => 'holder:' + id), ...pending.map(entry => 'receipt:' + entry.id)]),
    });
  }
  if (actor.roles.includes('director') && state.coffeeTransactions?.length) {
    const {funds,pending}=custodyIssues({...state,livestockEntries:state.coffeeTransactions});
    if (funds.length || pending.length) mobile.push({
      id:'coffee-custody',title:'Inactive manager has unresolved coffee proceeds',
      detail:'Verify coffee proceeds and outstanding receipts in Handovers.',view:'production',
      target:{productionTab:'Handovers',recordId:'coffee-custody'},actionLabel:'Resolve proceeds',severity:'urgent',
      ...group([...funds.map(([id])=>'holder:'+id),...pending.map(e=>'receipt:'+e.id)]),
    });
  }
  for (const handover of [true,false]) {
    const entries=(state.coffeeTransactions || []).filter(e=>(e.kind==='handover')===handover && belongsToWeek(e.date) && canReview(e,actor));
    if (!entries.length) continue;
    mobile.push({
      id:handover?'coffee-handovers':'coffee-sales',
      title:handover?'Coffee proceeds awaiting receipt':'Coffee sales and payments awaiting review',
      detail:'Confirm payments only after receiving the money.',view:'production',
      target:{productionTab:handover?'Handovers':'Crop sales',weekStart:week,recordId:entries[0].id},
      actionLabel:handover?'Review handovers':'Review coffee sales',...records(entries),severity:'warning',expiresAt:nextWeekAt,
    });
  }
  if (actor.roles.includes('director')) {
    const entries=(state.hassTransactions ?? []).filter(e=>e.status==='pending' && belongsToWeek(e.date) && e.recordedBy!==actor.id);
    if (entries.length) mobile.push({
      id:'hass-receipts',title:'Hass sales and payments awaiting confirmation',
      detail:'Verify the buyer’s payment directly before confirming receipt.',view:'production',
      target:{productionTab:'Crop sales',weekStart:week,recordId:entries[0].id},
      actionLabel:'Review Hass sales',...records(entries),severity:'warning',expiresAt:nextWeekAt,
    });
  }
  const pendingLivestock = state.livestockEntries?.filter(entry => belongsToWeek(entry.date) && canReview(entry, actor)) || [];
  for (const tab of [undefined, 'Livestock sales', 'Handovers'] as const) {
    const entries = pendingLivestock.filter(e => livestockFinanceTab(e.kind) === tab);
    if (!entries.length) continue;
    mobile.push({
      id: tab === 'Handovers' ? 'livestock-handovers' : tab ? 'livestock-sales' : 'livestock-review',
      title: tab === 'Handovers' ? 'Livestock proceeds awaiting receipt' : tab ? 'Livestock sales awaiting review' : 'Livestock entries awaiting review',
      detail: tab ? 'Confirm payments only after receiving the money.' : 'Review animal, production and stock entries.',
      view: tab ? 'production' : 'livestock', actionLabel: tab ? 'Review ' + tab.toLowerCase() : 'Review livestock',
      target: {productionTab:tab, weekStart:week, recordId:entries.length === 1 ? entries[0].id : undefined},
      ...records(entries), severity: 'warning', expiresAt: nextWeekAt,
    });
  }
  for (const w of state.weeks) {
    if (actor.roles.includes('manager')) {
      const returns = w.returnRequests?.filter(r => !r.review && r.movement.recordedBy !== actor.id) ?? [];
      if (returns.length) mobile.push({ id: 'cash-returns:' + w.weekStart, title: 'Reserved wage cash return awaiting review',
        detail: 'Verify the handover and how unpaid wages will be covered.', view: 'payroll', ...group(returns.map(r => r.movement.id)), severity: 'urgent',
        actionLabel: 'Review return', target: {weekStart:w.weekStart,payrollTab:'cash'} });
    }
    if (!w.transfers?.length) continue;
    const balance = mobileWages(state, w);
    for (const t of w.transfers) {
      const target = { weekStart: w.weekStart, payrollTab: 'transfers' as const, recordId: t.requestId ?? DIRECT_TRANSFER };
      const amount = money(totalSent(t));
      if (actor.roles.includes('director')) {
        if (!t.confirmation && !activeRecipient(state,t.managerId,t.managerEmail)) mobile.push({
          id: 'transfer-custody:' + t.id, title: 'Verify the receiving manager',
          detail: t.managerName + ' is inactive or unverified for ' + t.reference + ' · ' + amount,
          target, count: 1, view: 'payroll', actionLabel: 'Review custody', severity: 'urgent' });
        if (t.report && !t.confirmation) mobile.push({ id: 'dispute:' + t.id, title: 'Mobile Money discrepancy', detail: t.managerName + ' reported a different amount for ' + t.reference,
          target, count: 1, view: 'payroll', actionLabel: 'Review transfer', severity: 'urgent' });
      } else if (receivesTransfer(t, actor) && !t.confirmation) {
        mobile.push({ id: 'ack:' + t.id, title: t.report ? 'Mobile Money discrepancy open' : 'Confirm Mobile Money received',
          detail: t.network + ' · ' + amount + ' · ' + t.reference, target, count: 1, view: 'payroll', actionLabel: 'Review transfer', severity: 'warning' });
      } else if (isClerk && balance.available(t) > 0) {
        mobile.push({ id: 'withdraw:' + t.id, title: 'Wage funds held in Mobile Money', detail: 'Record the physical wage cash only after withdrawal. Reference ' + t.reference,
          target, count: 1, view: 'payroll', actionLabel: 'View receipt', severity: 'info' });
      }
    }
  }
  if (actor.roles.includes('director')) {
    for (const report of state.foodDailyReports || []) {
      if (report.status !== 'approved' || !belongsToWeek(report.date)) continue;
      const excess = FOOD_ITEMS.filter(item => report.issuedKg[item] > report.recommendedKg[item]);
      if (!excess.length) continue;
      const details = excess.map(item => FOOD_LABELS[item] + ' +' + Number((report.issuedKg[item] - report.recommendedKg[item]).toFixed(3)) + ' kg');
      mobile.push({ id: 'food-excess:' + report.id, title: 'Food above estimate · ' + prettyDate(report.date),
        detail: details.join(', ') + '. ' + (report.adjustmentReason || ''), view: 'inputs', actionLabel: 'View food report',
        count: 1, severity: 'warning', expiresAt: nextWeekAt, target: { storeSection: 'foods', recordId: report.id, date: report.date } });
    }
    // Read-only notification, never expose a request before manager release.
    const directorRequests: AttentionItem[] = state.weeks
      .flatMap(w => requisitionsForWeek(w).filter(r => !!r.directorSubmittedAt && !r.returnedAt && !r.cancelledAt &&
        (r.payrollSupplement || w.weekStart === week))
        .map(r => ({ r, remaining: transferRoom(state, w, r).remaining }))
        .filter(item => item.remaining > 0)
        .map<AttentionItem>(({ r, remaining }) => ({ id: `director-funding:${r.id}`, title: r.payrollSupplement ? 'Supplementary payroll request · ' + money(remaining) : `Funding request submitted · ${prettyDate(r.cutoffDate || w.weekStart)}`,
          detail: money(remaining) + ' still to send. Review the latest balance before transferring money.', view: 'payroll',
          actionLabel: 'Review funding', count: 1, severity: 'info', target: { weekStart: w.weekStart, payrollTab: 'transfers', recordId: r.id } })));
    return [...mobile, ...directorRequests, ...stockItems, ...teaStockItems];
  }
  if (!isClerk && !isManager) return [];
  const currentWeek = state.weeks.find(w => w.weekStart === week);
  const end = currentWeek ? payrollEndDate(state, currentWeek) : addDays(week, 5);
  const items: AttentionItem[] = [...mobile];
  // Week-specific tasks expire at the boundary even before the next background read.
  const add = (item: AttentionItem) => { if (item.count > 0) items.push({ ...item, expiresAt: item.expiresAt || nextWeekAt }); };
  const eligible = state.people.filter(p => p.kind === 'casual' && p.active && currentPerson(p, week, state) && (p.recruitedOn || week) <= today);

  if (isClerk) {
    if (!closure(state, today) && today <= end && clock.minutes < ATTENDANCE_CUTOFF && !currentWeek?.final && state.weeklyCasualStart && week >= state.weeklyCasualStart) {
      const unmarked = eligible.filter(p => isDailyTeam(p.team) && p.recruitmentWeek === week && !state.attendance.some(a => a.personId === p.id && a.date === today && a.team === p.team));
      const dueAt = instant(today, '08:00');
      add({ id: `attendance:${today}`, title: 'Casual attendance closes at 08:00', detail: `${plural(unmarked.length, 'worker')} not yet checked in. Mark only workers confirmed present in the supervisor’s book.`, view: 'register', actionLabel: 'Open today’s register', ...records(unmarked), severity: clock.minutes >= 7 * 60 ? 'urgent' : 'warning', target: { weekStart: week, date: today, registerSection: unmarked[0]?.team }, dueAt, expiresAt: dueAt, floating: true });
    }
    if (state.weeklyPluckerStart && today <= end && !currentWeek?.final) {
      const roster = morningPluckerRoster(state, today);
      if (roster.length && !morningPluckerReport(state, today)) {
        const dueAt = instant(today, '10:00');
        const beforeClose = clock.minutes < PLUCKER_MORNING_CUTOFF;
        add({ id: `plucker-morning:${today}`,
          title: beforeClose ? 'Morning plucker attendance closes at 10:00' : 'Morning plucker report still needs finalising',
          detail: beforeClose ? `Mark the ${plural(roster.length, 'eligible plucker')} present before 10:00 AM, then create the morning attendance report for the food calculator.` : 'The attendance deadline has passed; no new check-ins are allowed. Create a report only from marks saved before the deadline.',
          view: 'register', actionLabel: beforeClose ? 'Open morning attendance' : 'Finish morning report', count: 1,
          severity: beforeClose && clock.minutes >= 9 * 60 ? 'urgent' : 'warning',
          target: { weekStart: week, date: today, registerSection: 'tea_pluckers', recordId: `morning:${today}` },
          ...(beforeClose ? { dueAt, expiresAt: dueAt, floating: true } : {}),
        });
      }
      for (const day of weekDates(week).filter(d => d < today)) {
        if (morningPluckerReport(state, day) || !(state.morningPluckerMarks || []).some(mark => mark.date === day)) continue;
        add({ id: `plucker-morning-past:${day}`, title: `Earlier morning attendance report missing · ${prettyDate(day)}`,
          detail: 'Saved check-in marks are locked. Create the original date’s morning report without adding or changing attendance.',
          view: 'register', actionLabel: 'Finish morning report', count: 1, severity: 'warning',
          target: { weekStart: week, date: day, registerSection: 'tea_pluckers', recordId: `morning:${day}` },
        });
      }
    }
    if (recruitmentOpen(state, clock.registerWeek, now)) {
      const dueAt = instant(addDays(clock.registerWeek, 1), '18:00');
      add({ id: `recruitment:${clock.registerWeek}`, title: 'Casual recruitment window is open', detail: 'Add any remaining tea shamba, coffee or Hass workers before Tuesday 18:00. Plucker recruitment stays open separately.', view: 'recruitment', actionLabel: 'Open recruitment', count: 1, severity: clock.day === 2 ? 'warning' : 'info', target: { weekStart: clock.registerWeek }, dueAt, expiresAt: dueAt, floating: true });
    }
    if (!closure(state, today) && !currentWeek?.final) {
      const missingStaff = state.people.filter(p => p.kind === 'staff' && p.active && !state.attendance.some(a => a.personId === p.id && a.date === today));
      const midnight = instant(addDays(today,1), '00:00');
      add({ id: `staff-attendance:${today}`, title: 'Staff attendance needs recording', detail: `Mark ${plural(missingStaff.length, 'staff member')} for ${prettyDate(today)} before attendance locks at midnight Uganda time.`, view: 'register', actionLabel: 'Record staff attendance', ...records(missingStaff), severity: 'info', dueAt: midnight, expiresAt: midnight, target: { weekStart: week, date: today, registerSection: 'staff' } });
    }
    if (state.weeklyPluckerStart && !currentWeek?.final) {
      for (const date of weekDates(week).filter(date => date <= today && date <= end && !closure(state, date))) {
        const pluckers = eligible.filter(p => p.team === 'tea_pluckers' && p.recruitmentWeek === week && (p.recruitedOn || week) <= date);
        if (!pluckers.length || state.dailyPluckingReports?.some(r => r.date === date) || state.deliveries.some(d => d.date === date)) continue;
        add({ id: `leaf-report:${date}`, title: `Leaf report pending · ${prettyDate(date)}`, detail: 'Finish entering each eligible plucker’s kilograms, including zero where appropriate, then create the final report.', view: 'register', actionLabel: 'Open plucker register', count: 1, severity: date < today ? 'warning' : 'info', target: { weekStart: week, date, registerSection: 'tea_pluckers' } });
      }
    }
    const pendingDeliveries = state.deliveries.filter(delivery => {
      if (delivery.date >= today || !belongsToWeek(delivery.date)) return false;
      const matched = state.receipts.reduce((sum, receipt) => sum + receipt.coverage.filter(c => c.deliveryId === delivery.id).reduce((total, c) => total + c.fieldKg, 0), 0);
      return deliveryFieldKg(delivery) - matched > .0005;
    }).sort((a, b) => a.date.localeCompare(b.date));
    if (pendingDeliveries.length) add({ id: 'factory-receipts', title: `${plural(pendingDeliveries.length, 'delivery', 'deliveries')} awaiting factory figures`, detail: `Record the returned receipt against its original delivery date. The oldest unmatched delivery is ${prettyDate(pendingDeliveries[0].date)}.`, view: 'tea', actionLabel: 'Open tea deliveries', ...records(pendingDeliveries), severity: 'warning', target: { weekStart: mondayOf(pendingDeliveries[0].date), date: pendingDeliveries[0].date } });
    if (canRecordFood(actor)) {
      if (!closure(state, today) && !hasOtherIssue(state, today)
        && !state.foodDailyReports?.some(row => row.date === today && row.status !== 'cancelled')) {
        const midnight = instant(addDays(today, 1), '00:00');
        add({ id: 'food-missing:' + today, title: 'Today’s food usage is missing',
          detail: 'Submit one daily report for permanent staff and tea pluckers. A late submission requires an explanation.',
          view: 'inputs', actionLabel: 'Record daily usage', count: 1, severity: 'info', dueAt: midnight, expiresAt: midnight,
          target: { storeSection: 'foods', date: today, recordId: 'daily-food-' + today } });
      }
      const returnedReports = (state.foodDailyReports || []).filter(report => report.status === 'returned' && belongsToWeek(report.date));
      add({ id: 'food-report-returned', title: `${plural(returnedReports.length, 'daily food report')} returned for correction`, detail: 'Open the original report, read the manager’s reason, and resubmit corrected quantities or source details.', view: 'inputs', actionLabel: 'Open food calculator', target: { storeSection: 'foods', date: returnedReports[0]?.date, recordId: returnedReports[0]?.id }, ...records(returnedReports), severity: 'warning' });
    }
    if (canRecordFood(actor)) {
      const returned = (state.foodEntries || []).filter(entry => entry.status === 'returned' && belongsToWeek(entry.date));
      add({ id: 'food-returned', title: `${plural(returned.length, 'food entry', 'food entries')} returned for correction`, detail: 'Read the manager’s review note, correct the details and resubmit for approval.', view: 'inputs', actionLabel: 'Review returned food entries', target: { storeSection: 'foods', weekStart: week, date: today }, ...records(returned), severity: 'warning' });
    }
    if (hassCanRecord(actor)) {
      const returned = (state.hassEntries || []).filter(entry => entry.status === 'returned' && belongsToWeek(entry.date));
      add({ id: 'hass-returned', title: `${plural(returned.length, 'Hass entry', 'Hass entries')} returned for correction`, detail: 'Correct the Hass input or harvest record and resubmit for approval.', view: 'hass', actionLabel: 'Open Hass operations', ...records(returned), severity: 'warning', target: { weekStart: week, date: today, recordId: returned[0]?.id } });
    }
    if (teaCanRecord(actor)) {
      const returned = (state.teaInputEntries || []).filter(entry => entry.status === 'returned' && belongsToWeek(entry.date));
      add({ id: 'tea-input-returned', title: `${plural(returned.length, 'input entry', 'input entries')} returned for correction`, detail: 'Correct the input record and submit it again.', view: 'inputs', actionLabel: 'Open Store', ...records(returned), severity: 'warning', target: { weekStart: week, date: today, recordId: returned[0]?.id } });
    }
    if (coffeeCanRecord(actor)) {
      const returned = (state.coffeeEntries || []).filter(entry => entry.status === 'returned' && belongsToWeek(entry.date));
      add({ id: 'coffee-returned', title: `${plural(returned.length, 'coffee entry', 'coffee entries')} returned for correction`, detail: 'Review the manager’s coffee notes, correct the entry, and resubmit.', view: 'coffee', actionLabel: 'Open coffee records', ...records(returned), severity: 'warning', target: { weekStart: week, date: today } });
    }
    if (canRecordWorkerPayment(actor)) {
      for (const payrollWeek of state.weeks.filter(w => w.final && w.weekStart === week && payrollEndDate(state, w) <= today)) {
        const unpaid = paymentRegister(state, payrollWeek.weekStart).filter(worker => worker.status === 'unpaid' || worker.status === 'part_paid');
        add({ id: `payments:${payrollWeek.weekStart}`, title: `${plural(unpaid.length, 'worker')} awaiting recorded payment`, detail: `Week of ${prettyDate(payrollWeek.weekStart)}. Record payment only after the manager hands over cash and the worker acknowledges receipt.`, view: 'payroll', actionLabel: 'Open weekly payments', ...group(unpaid.map(worker => worker.workerId)), severity: 'warning', target: { weekStart: payrollWeek.weekStart, payrollTab: 'payments' } });
      }
    }
  }

  const requests = currentWeek ? requisitionsForWeek(currentWeek) : [];
  const latestActive = requests.filter(r => !r.cancelledAt && !r.returnedAt && !requisitionExpired(r, now)).at(-1);
  const noon = instant(today, '12:00');
  if (isClerk && !currentWeek?.final && !requests.at(-1)?.cancelledAt && requisitionWindow(week, now, currentWeek?.calendar) && !latestActive) {
    const payday = currentWeek?.calendar ? calendarSchedule(week, currentWeek.calendar).paymentDate! : addDays(today, 1);
    const expenses = availableRequisitionExpenses(state, week, today, now);
    if (eligible.length || expenses.length)
      add({ id: `requisition:${week}`, title: `Paying on ${prettyDate(payday)}?`,
        detail: 'Enter both green leaf estimates and send the request to the manager in time for release before noon.',
        view: 'payroll', actionLabel: 'Open requisition', count: 1, severity: 'info', expiresAt: noon,
        target: { weekStart: week, payrollTab: 'forecast' } });
  }

  if (isManager) {
    const dailyReports = (state.foodDailyReports || []).filter(report => belongsToWeek(report.date) && canApproveFoodDailyReport(actor, report));
    add({ id: 'food-report-approval', title: `${plural(dailyReports.length, 'daily food issue report')} awaiting approval`, detail: 'One report contains beans, posho and salt. Review the quantities together. Approval deducts only the foods issued.', view: 'inputs', actionLabel: 'Review food reports', target: { storeSection: 'foods', date: dailyReports[0]?.date, recordId: dailyReports[0]?.id }, ...records(dailyReports), severity: 'warning' });
  }
  if (isManager) {
    const food = (state.foodEntries || []).filter(entry => belongsToWeek(entry.date) && canApproveFood(actor, entry));
    add({ id: 'food-approval', title: `${plural(food.length, 'food entry', 'food entries')} awaiting approval`, detail: 'Review restocks, opening counts and daily usage. Approved entries update stock and become locked.', view: 'inputs', actionLabel: 'Review food entries', target: { storeSection: 'foods', weekStart: week, date: today }, ...records(food), severity: 'warning' });
    const pendingTeaInputs = (state.teaInputEntries || []).filter(entry => belongsToWeek(entry.date) && teaCanApprove(actor, entry));
    add({ id: 'tea-input-approval', title: `${plural(pendingTeaInputs.length, 'input entry', 'input entries')} awaiting approval`, detail: 'Review receipts, field assignments and tea applications in the shared store.', view: 'inputs', actionLabel: 'Review inputs', ...records(pendingTeaInputs), severity: 'warning', target: { weekStart: week, date: today, recordId: pendingTeaInputs[0]?.id } });
    const pendingHass = (state.hassEntries || []).filter(entry => belongsToWeek(entry.date) && hassCanApprove(actor, entry));
    add({ id: 'hass-approval', title: `${plural(pendingHass.length, 'Hass entry', 'Hass entries')} awaiting approval`, detail: 'Review Hass fertilizer, chemical and fresh avocado harvest records before locking them.', view: 'hass', actionLabel: 'Review Hass records', ...records(pendingHass), severity: 'warning', target: { weekStart: week, date: today, recordId: pendingHass[0]?.id } });
    const pendingCoffee = (state.coffeeEntries || []).filter(entry => belongsToWeek(entry.date) && coffeeCanApprove(actor, entry));
    add({ id: 'coffee-approval', title: `${plural(pendingCoffee.length, 'coffee entry', 'coffee entries')} awaiting approval`, detail: 'Review fertilizer, chemical, harvest and drying figures before locking them.', view: 'coffee', actionLabel: 'Review coffee records', target: { weekStart: week, date: today }, ...records(pendingCoffee), severity: 'warning' });
    const expenses = state.expenses.filter(expense => belongsToWeek(expense.date) && canApproveExpense(actor, expense));
    add({ id: 'expense-approval', title: `${plural(expenses.length, 'expense')} awaiting approval`, detail: 'Check the clerk’s expense details before approval. Managers approve the record without changing its details.', view: 'expenses', actionLabel: 'Review expenses', target: { weekStart: week, date: today }, ...records(expenses), severity: 'warning' });
    for (const payrollWeek of state.weeks.filter(w=>w.weekStart===week)) {
      for(const req of requisitionsForWeek(payrollWeek).filter(r=>!r.cancelledAt&&!r.returnedAt&&!r.directorSubmittedAt&&!requisitionExpired(r, now)&&r.submittedBy!==actor.id)) {
        add({id:`requisition-approval:${req.id}`,title:req.approvedAt?'Approved requisition awaiting director submission':'Pay requisition awaiting manager approval',...(req.paymentDate ? { dueAt: noon, expiresAt: noon } : {}),detail:req.paymentDate ? `Check recorded work, estimates and expenses for payment on ${prettyDate(req.paymentDate)}. Release to the director before noon.` : req.approvedAt?'Release the approved requisition to the director as a separate action.':'Review the clerk’s frozen actual-work figures and eligible expenses; return with a reason if incorrect.',view:'payroll',actionLabel:req.approvedAt?'Submit to director':'Review requisition',count:1,severity:'warning',target:{weekStart:payrollWeek.weekStart,payrollTab:'forecast',recordId:req.id}});
      }
    }
    const supplement = currentWeek && payrollSupplement(state, currentWeek);
    if (supplement?.amount) add({
      id: 'payroll-supplement:' + week, title: 'Additional plucking funds needed', severity: 'warning', count: 1,
      detail: money(supplement.amount) + ' above existing wage funding. Review and send to the director.',
      actionLabel: 'Review shortfall', view: 'payroll', target: { weekStart: week, payrollTab: 'reconciliation' },
    });
    if (!closure(state, today) && today === end && clock.minutes >= ATTENDANCE_CUTOFF && !currentWeek?.final && eligible.length) {
      add({ id: `payroll-review:${week}`, title: 'Payment day payroll needs review', detail: 'Check actual attendance and final leaf reports through today before approving wages.', view: 'payroll', actionLabel: 'Review weekly payroll', count: 1, severity: 'info', target: { weekStart: week, payrollTab: 'weekly' } });
    }
  }

  for (const item of [...stockItems, ...teaStockItems]) add({ ...item, target: { weekStart: week, date: today, ...item.target } });
  return items.sort((a, b) => priority[a.severity] - priority[b.severity] || (a.dueAt || 'z').localeCompare(b.dueAt || 'z') || a.id.localeCompare(b.id));
}

/** Renew the clerk's unread supplier reminder each Monday until settlement. */
export function buildApprovedBalances(state: EstateState, actor: Actor, now = new Date()): AttentionItem[] {
  if (!actor.roles.some(role => role === 'clerk' || role === 'manager')) return [];
  const week = mondayOf(casualClock(now).today);
  const suppliers: AttentionItem[] = actor.roles.includes('clerk') ? state.expenses
    .filter(e => e.approvedAt && e.date < week && e.amount > e.paid)
    .sort((a,b) => a.date.localeCompare(b.date))
    .map(e => ({
      id: `supplier-payment:${e.id}:${week}`, title: 'Outstanding supplier payment · ' + e.supplier,
      detail: `${prettyDate(e.date)} · ${e.reference || e.description} · ${money(e.amount - e.paid)}. Check the payment record before paying. If already paid, enter the actual payment date and reference.`,
      view: 'expenses', actionLabel: 'Review supplier payment', count: 1, severity: 'warning',
      target: { weekStart: mondayOf(e.date), date: e.date, recordId: e.id },
    })) : [];
  const wages = state.weeks.filter(payrollWeek => payrollWeek.weekStart < week && !!payrollWeek.final).flatMap(payrollWeek => {
    const unpaid = paymentRegister(state, payrollWeek.weekStart).filter(worker => worker.status === 'unpaid' || worker.status === 'part_paid');
    if (!unpaid.length) return [];
    return [{ id: `approved-payments:${payrollWeek.weekStart}`, title: `${plural(unpaid.length, 'worker')} with an approved unpaid balance`, detail: `Week of ${prettyDate(payrollWeek.weekStart)}. These approved wages remain owed in their original payroll week and are separate from this week's work.`, view: 'payroll' as const, actionLabel: 'Review original weekly payments', ...group(unpaid.map(worker => worker.workerId)), severity: 'info' as const, target: { weekStart: payrollWeek.weekStart, payrollTab: 'payments' as const } }];
  }).sort((a, b) => a.target.weekStart.localeCompare(b.target.weekStart));
  return [...suppliers, ...wages];
}

/** Human-readable remaining time. Negative values explicitly identify a passed deadline. */
export function attentionCountdown(dueAt: string, nowMs: number): string {
  const difference = new Date(dueAt).getTime() - nowMs;
  if (!Number.isFinite(difference)) return '';
  const seconds = Math.max(0, Math.ceil(Math.abs(difference) / 1000));
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60), remainder = seconds % 60;
  const text = `${days ? `${days}d ` : ''}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  return difference < 0 ? `Deadline passed ${text} ago` : difference === 0 ? 'Deadline reached' : `${text} remaining`;
}

export function attentionVisible(item: AttentionItem, nowMs: number): boolean { return !item.expiresAt || nowMs < new Date(item.expiresAt).getTime(); }

export interface AttentionFeatureCounts {
  counts: Record<string, number>;
  approvedBalances: Record<string, number>;
}

/** Reuse the bell's live feed; earlier drafts and approved balances stay distinct. */
export function attentionFeatureCounts(items: AttentionItem[], draftCount: number, approvedBalances: AttentionItem[], nowMs: number): AttentionFeatureCounts {
  const counts: Record<string, number> = {}, balances: Record<string, number> = {};
  for (const item of items) {
    if (item.count > 0 && attentionVisible(item, nowMs)) counts[item.view] = (counts[item.view] || 0) + item.count;
  }
  if (draftCount > 0) counts.drafts = draftCount;
  for (const item of approvedBalances) {
    if (item.count > 0 && attentionVisible(item, nowMs)) balances[item.view] = (balances[item.view] || 0) + item.count;
  }
  return { counts, approvedBalances: balances };
}

export function attentionAccountScope(actor: Actor): string {
  return `live:${actor.id}:${[...actor.roles].sort().join(',')}`;
}

export type AttentionSection = 'current' | 'drafts' | 'balances';

// Remember only identities and counts. A countdown tick or a smaller backlog is
// not a new notification. Drop resolved entries so a recurrence is visible.
export function notificationState(
  groups: { current: AttentionItem[]; balances: AttentionItem[]; drafts: { id: string; status: string }[] },
  previous: Record<string, number>,
  viewed?: AttentionSection,
) {
  const seen: Record<string, number> = {};
  const unread = new Set<AttentionSection>();
  for (const section of ['current', 'drafts', 'balances'] as const) {
    for (const item of groups[section]) {
      function track(identity: unknown[], count: number) {
        const key = JSON.stringify([section, item.id, ...identity]);
        const read = section === viewed ? count : Math.min(count, previous[key] ?? 0);
        if (read > 0) seen[key] = read;
        if (read < count) unread.add(section);
      }
      if ('status' in item) {
        track([item.status], 1);
      } else if (item.recordIds?.length) {
        // A replacement can leave the total unchanged. The first clickable target can also change.
        for (const id of item.recordIds) track(['record', id, item.severity, item.dueAt, item.expiresAt], 1);
      } else {
        track([item.target?.recordId, item.severity, item.dueAt, item.expiresAt], item.count);
      }
    }
  }
  return { seen, unread };
}

export function floatingAttention(items: AttentionItem[], nowMs: number, snoozed: Record<string, number>): AttentionItem | undefined {
  return items.filter(item => item.floating && item.dueAt && attentionVisible(item, nowMs) && (snoozed[item.id] || 0) <= nowMs && new Date(item.dueAt).getTime() - nowMs <= 60 * 60 * 1000)
    .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime())[0];
}
