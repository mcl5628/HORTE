import { activeInvoice } from './coffee-sales';
/**
 * HORTE's read-only analytics projection. Never saves data, mutates the source,
 * or derives an official figure from an unapproved record or a funding estimate.
 * All dates are Africa/Kampala business dates (YYYY-MM-DD), inclusive.
 */
import { hassSummary } from './hass';
import { hassStockReport, harvestRegister } from './crop-stock';
import { periodCash, ugandaDate } from './analytics-cash';
import { livestockReport } from './livestock-report';
import { closure } from './work-calendar';
import type { EstateState, Team, FoodItem, Attendance } from './types';
import { addDays, mondayOf } from './format';
import { DAILY_TEAMS, casualClock, currentPerson } from './casual-register';
import { calculatePayroll, deliveryFieldKg, receiptFactoryShares, allRequisitions, requisitionExpired, daysAfterPayroll } from './domain';
import { foodBalances, foodReport } from './food';
import { coffeeSummary } from './coffee';

const iso = /^\d{4}-\d{2}-\d{2}$/;
export function analyticsDate(value: string): string {
  if (!iso.test(value) || Number(value.slice(0, 4)) < 1900) throw new Error('Choose a valid date (YYYY-MM-DD).');
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('Choose a valid calendar date.');
  return value;
}
export function analyticsRange(from: string, to: string) {
  const start = analyticsDate(from), end = analyticsDate(to);
  if (start > end) throw new Error('The start date must not be after the end date.');
  const days = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000) + 1;
  if (days > 366) throw new Error('Choose a period of 366 days or less. Use another period to review earlier years.');
  return { from: start, to: end, days };
}
// Calendar weeks include Sunday activity. A future recruitment week has no actuals yet.
export function analyticsWeek(today: string, selectedWeek?: string) {
  const from = mondayOf(selectedWeek && selectedWeek <= today ? selectedWeek : today);
  const sunday = addDays(from, 6);
  return analyticsRange(from, sunday < today ? sunday : today);
}
export function previousAnalyticsRange(from: string, to: string) {
  const {days}=analyticsRange(from,to);
  const start = addDays(from, -days);
  return start < '1900-01-01' ? null : {from:start,to:addDays(from,-1)};
}
const round = (n: number) => Math.round(n * 1000) / 1000;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const within = (date: string, from: string, to: string) => date >= from && date <= to;
const casualTeam = (team: Team) => DAILY_TEAMS.includes(team as typeof DAILY_TEAMS[number]);

export interface AnalyticsDaily {
  date: string;
  milk: number | null; eggs: number | null;
  fieldKg: number; factoryKg: number; matchedFieldKg: number;
  teaPluckers: number; teaZeroKg: number; pluckersReported: boolean;
  casualPresent: number; casualAbsent: number; casualEligible: number; casualUnconfirmed: number;
  casualByTeam: Record<'tea_casuals'|'coffee'|'hass', { eligible: number; present: number; absent: number; unconfirmed: number }>;
  wages: number; payments: number; collections: number; supplierPayments: number; expenseAmount: number; foodUsedKg: number; coffeeHarvestKg: number; coffeeDryKg: number;
}
export interface AnalyticsSector {
  team: 'tea_casuals'|'coffee'|'hass';
  registered: number; presentDays: number; absentDays: number; unconfirmedDays: number; eligibleDays: number; attendanceRate: number | null;
}
export interface AnalyticsResult {
  from: string; to: string; days: number; asOf: string;
  workforce: { registered: number; presentDays: number; absentDays: number; unconfirmedDays: number; attendanceRate: number | null; staffPresentDays: number; staffAbsentDays: number; staffUnmarkedDays: number; pluckersWorkedDays: number; pluckerZeroDays: number; completedLeafReports: number; sector: AnalyticsSector[] };
  tea: { fieldKg: number; factoryKg: number; matchedFieldKg: number; pendingKg: number; varianceKg: number; variancePercent: number | null; gainKg: number; lossKg: number; deliveries: number; receipts: number; reportedKg: number };
  payroll: { wagesEarned: number; approvedWeekWages: number; wagesPaid: number; wagesOwedAllWeeks: number; cashReceived: number; cashReturned: number; cashBalanceAllWeeks: number; incompleteDailyEntries: number; approvedWeeks: number; requisitionsSubmitted: number; requisitionsApproved: number };
  cashFlow: Pick<ReturnType<typeof periodCash>, 'buyers' | 'suppliers' | 'byCrop'>;
  expenses: { approvedAmount: number; paidAmount: number; unpaidAmount: number; approvedCount: number; awaitingCount: number; byCategory: { category: string; amount: number }[] };
  foods: { usedKg: number; restockedKg: number; pendingCount: number; rows: {item: FoodItem; usedKg: number; restockedKg: number; balanceKg: number; restockCost: number}[] };
  coffee: { inputTotals: ReturnType<typeof coffeeSummary>['inputTotals']; inputCount: number; inputKg: number; inputLitres: number; harvestedKg: number; driedKg: number; dryingRecoveryPairs: number; meanRecoveryPct: number | null; awaitingCount: number };
  hass: {harvestedKg:number; rejectedKg:number; stock:ReturnType<typeof hassStockReport>; paidToDirector:number; pendingPayments:number};
  sales: { recordedTotal: number; receivedTotal: number; outstandingTotal: number; entries: number; byCrop: { crop: 'tea'|'coffee'|'hass'; total: number; received: number }[]; productionEntries: number };
  livestock: ReturnType<typeof livestockReport>;
  pending: { expenses: number; foods: number; coffee: number; hass:number; livestock: number; requisitions: number; reports: number; factoryReceipts: number };
  records: { activeStaff: number; activeAccounts: number; auditEvents: number; workerRecruitments: number; wageRates: number; cashCounts: number };
  daily: AnalyticsDaily[];
  series: { label: string; date: string; milk: number | null; eggs: number | null; fieldKg: number; factoryKg: number | null; matchedFieldKg: number; casualPresent: number; wages: number; payments: number; expenseAmount: number; coffeeHarvestKg: number }[];
}

function payrollAtEnd(state: EstateState, to: string) {
  const reopened = new Map<string, string>();
  for (const event of state.audit) {
    if (event.action !== 'payroll.reopen') continue;
    try {
      const id = JSON.parse(event.detail)?.before?.id;
      const date = ugandaDate(event.at);
      if (id && date) reopened.set(id, date);
    } catch { /* A legacy description cannot establish an earlier approval window. */ }
  }
  const approved = new Map<string, NonNullable<EstateState['weeks'][number]['final']>>();
  for (const week of state.weeks) {
    const snapshots = [...(week.finalHistory ?? []), week.final];
    for (const final of snapshots) {
      if (!final || (ugandaDate(final.approvedAt) ?? '9999-12-31') > to) continue;
      if (final === week.final || (reopened.get(final.id) ?? '') > to) approved.set(week.weekStart, final);
    }
  }
  return approved;
}
const sectorZero = (): AnalyticsDaily['casualByTeam'] => ({
  tea_casuals:{eligible:0,present:0,absent:0,unconfirmed:0},
  coffee:{eligible:0,present:0,absent:0,unconfirmed:0},
  hass:{eligible:0,present:0,absent:0,unconfirmed:0},
});
function seriesBuckets(daily: AnalyticsDaily[], days: number): AnalyticsResult['series'] {
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
  const groups = new Map<string, AnalyticsResult['series'][number]>();
  for (const row of daily) {
    const key = days > 120 ? row.date.slice(0,7) : days > 35 ? mondayOf(row.date) : row.date;
    let group = groups.get(key);
    if (!group) {
      group = {date:key,label: days>120 ? new Date(`${key}-01T12:00:00Z`).toLocaleDateString('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'}) : days>35 ? label(key) : label(row.date),milk:null,eggs:null,fieldKg:0,factoryKg:null,matchedFieldKg:0,casualPresent:0,wages:0,payments:0,expenseAmount:0,coffeeHarvestKg:0};
      groups.set(key,group);
    }
    group.fieldKg += row.fieldKg;
    if (row.milk !== null) group.milk = round((group.milk ?? 0) + row.milk);
    if (row.eggs !== null) group.eggs = (group.eggs ?? 0) + row.eggs;
    group.matchedFieldKg += row.matchedFieldKg;
    if (row.matchedFieldKg > 0) group.factoryKg = (group.factoryKg ?? 0) + row.factoryKg;
    group.casualPresent += row.casualPresent;
    group.wages += row.wages;
    group.payments += row.payments;
    group.expenseAmount += row.expenseAmount;
    group.coffeeHarvestKg += row.coffeeHarvestKg;
  }
  return [...groups.values()].map(g=>({...g,fieldKg:round(g.fieldKg),factoryKg:g.factoryKg === null ? null : round(g.factoryKg),coffeeHarvestKg:round(g.coffeeHarvestKg)}));
}

export function buildAnalytics(state: EstateState, from: string, to: string, now = new Date()): AnalyticsResult {
  const range=analyticsRange(from,to), clock=casualClock(now), asOf=clock.today;
  const { buyers, suppliers, byCrop: collectedByCrop, daily: movements } = periodCash(state,from,to,asOf);
  const livestock=livestockReport(state,from,to);
  const production=new Map(livestock.dailyProduction.map(d=>[d.date,d]));
  const days:AnalyticsDaily[]=[];
  for(let date=from;date<=to;date=addDays(date,1)) days.push({
    date,milk:production.get(date)?.milk??null,eggs:production.get(date)?.eggs??null,
    fieldKg:0,factoryKg:0,matchedFieldKg:0,teaPluckers:0,teaZeroKg:0,pluckersReported:false,
    casualPresent:0,casualAbsent:0,casualEligible:0,casualUnconfirmed:0,casualByTeam:sectorZero(),
    wages:0,payments:0,collections:movements.get(date)?.collected ?? 0,supplierPayments:movements.get(date)?.paid ?? 0,expenseAmount:0,foodUsedKg:0,coffeeHarvestKg:0,coffeeDryKg:0,
  });
  const byDay=new Map(days.map(d=>[d.date,d]));
  const closedDays = daysAfterPayroll(state);
  const sectorStats = Object.fromEntries(DAILY_TEAMS.map(t=>[t,{team:t,registered:new Set<string>(),presentDays:0,absentDays:0,unconfirmedDays:0,eligibleDays:0}])) as Record<typeof DAILY_TEAMS[number],{team:typeof DAILY_TEAMS[number];registered:Set<string>;presentDays:number;absentDays:number;unconfirmedDays:number;eligibleDays:number}>;
  const attendanceIndex=new Map<string,Attendance>();
  // Attendance is unique per person and date. Staff may work outside their home sector.
  for(const att of state.attendance) if(within(att.date,from,to)) attendanceIndex.set(`${att.date}|${att.personId}`,att);
  let staffPresentDays=0,staffAbsentDays=0,staffUnmarkedDays=0;
  for (const day of days) {
    if (day.date>asOf || closure(state, day.date)) continue;
    for (const p of state.people) {
      if(p.kind==='casual'&&casualTeam(p.team)) {
        if (closedDays.has(day.date)) continue;
        if (!currentPerson(p,mondayOf(day.date),state) || (p.recruitedOn||p.recruitmentWeek||'0000')>day.date) continue;
        const entry=attendanceIndex.get(`${day.date}|${p.id}`);
        const record=entry?.team===p.team ? entry : undefined;
        if (!p.active && !record) continue;
        const s=sectorStats[p.team as typeof DAILY_TEAMS[number]];
        s.registered.add(p.id);
        const d=day.casualByTeam[p.team as typeof DAILY_TEAMS[number]];
        d.eligible++;s.eligibleDays++;day.casualEligible++;
        if (record?.status==='present') {d.present++;s.presentDays++;day.casualPresent++;}
        else if (day.date===asOf && clock.minutes<8*60) {d.unconfirmed++;s.unconfirmedDays++;day.casualUnconfirmed++;}
        else {d.absent++;s.absentDays++;day.casualAbsent++;}
      } else if (p.kind==='staff') {
        const a=attendanceIndex.get(`${day.date}|${p.id}`);
        if (!p.active && !a) continue;
        if(a?.status==='present') staffPresentDays++;
        else if(a?.status==='absent') staffAbsentDays++;
        else staffUnmarkedDays++;
      }
    }
  }
  let pluckersWorkedDays=0,pluckerZeroDays=0,completedLeafReports=0,reportedKg=0;
  const reportDates=new Set<string>();
  for(const report of state.dailyPluckingReports||[]) {
    const day=byDay.get(report.date);if(!day)continue;
    reportDates.add(report.date);completedLeafReports++;day.pluckersReported=true;
    day.teaPluckers=report.rows.filter(r=>r.kg>0).length;day.teaZeroKg=report.rows.filter(r=>r.kg===0).length;
    pluckersWorkedDays+=day.teaPluckers;pluckerZeroDays+=day.teaZeroKg;reportedKg+=report.totalKg;
  }
  // Legacy field weighings are not silently treated as a finalized daily report.
  // Official tea delivery weights are taken from dispatched loads below.
  const delivered=new Map(state.deliveries.map(d=>[d.id,d]));
  const receiptShares=new Map<string,{field:number;factory:number}>();
  for(const receipt of state.receipts)for(const share of receiptFactoryShares(receipt)) {
    if(!delivered.has(share.deliveryId))continue;
    const old=receiptShares.get(share.deliveryId)||{field:0,factory:0};
    receiptShares.set(share.deliveryId,{field:old.field+share.fieldKg,factory:old.factory+share.factoryKg});
  }
  let fieldKg=0,factoryKg=0,matchedFieldKg=0,gainKg=0,lossKg=0,pendingKg=0,deliveries=0;
  const includedDeliveries=new Set<string>();
  for(const delivery of state.deliveries) {
    const day=byDay.get(delivery.date);if(!day)continue;
    includedDeliveries.add(delivery.id);deliveries++;
    const field=deliveryFieldKg(delivery),share=receiptShares.get(delivery.id)||{field:0,factory:0};
    const variance=share.factory-share.field;
    day.fieldKg=round(day.fieldKg+field);day.factoryKg=round(day.factoryKg+share.factory);day.matchedFieldKg=round(day.matchedFieldKg+share.field);
    fieldKg+=field;factoryKg+=share.factory;matchedFieldKg+=share.field;pendingKg+=Math.max(0,round(field-share.field));
    if(variance>0)gainKg+=variance;else lossKg-=variance;
  }
  const receipts=state.receipts.filter(r=>r.coverage.some(c=>includedDeliveries.has(c.deliveryId))).length;
  // Wage earning is placed on its actual work date, even where Saturday payroll
  // is not yet approved. Draft wages are explicitly marked as provisional in UI.
  const workWeeks=new Set<string>();
  for(const day of days) if(day.date<=asOf&&!closure(state, day.date))workWeeks.add(mondayOf(day.date));
  const payrolls = payrollAtEnd(state, to);
  let wagesEarned=0,incompleteDailyEntries=0,approvedWeeks=0,approvedWeekWages=0;
  for(const week of workWeeks) {
    const approved=payrolls.get(week);
    if(approved)approvedWeeks++;
    for(const row of approved?.rows ?? calculatePayroll(state,week))for(const d of row.daily) {
      const day=byDay.get(d.date);if(!day||d.date>asOf)continue;
      if(d.amount!==null){day.wages+=d.amount;wagesEarned+=d.amount;if(approved)approvedWeekWages+=d.amount;}
      else if(d.status !== 'not_recruited' && d.status !== 'not_started' && d.status !== 'future') incompleteDailyEntries++;
    }
  }
  let wagesPaid=0,cashReceived=0,cashReturned=0;
  for(const p of state.payments) {const d=byDay.get(p.date);if(d){d.payments+=p.amount;wagesPaid+=p.amount;}}
  for(const c of state.cash)if(within(c.date,from,to)){if(c.type==='receipt')cashReceived+=c.amount;else cashReturned+=c.amount;}
  const cashBalanceAllWeeks=sum(state.cash.filter(c=>c.date<=to).map(c=>c.type==='receipt'?c.amount:-c.amount))-sum(state.payments.filter(p=>p.date<=to).map(p=>p.amount));
  let wagesOwedAllWeeks=0;
  for (const [week, final] of payrolls) {
    const paid = sum(state.payments.filter(p => p.weekStart === week && p.date <= to).map(p => p.amount));
    wagesOwedAllWeeks += Math.max(0, final.total - paid);
  }
  let requisitionsSubmitted=0,requisitionsApproved=0;
  for (const request of allRequisitions(state)) {
    const requestDate = request.cutoffDate || addDays(request.weekStart, 4);
    if (!within(requestDate, from, to) || request.cancelledAt || request.returnedAt || requisitionExpired(request, now)) continue;
    requisitionsSubmitted++;
    if (request.approvedAt) requisitionsApproved++;
  }
  const expenses=state.expenses.filter(e=>within(e.date,from,to));
  const approvedExpenses=expenses.filter(e=>!!e.approvedAt);
  const approvedAmount=sum(approvedExpenses.map(e=>e.amount)),paidAmount=sum(approvedExpenses.map(e=>e.paid));
  const byCategory=new Map<string,number>();
  for(const e of approvedExpenses){byCategory.set(e.category,(byCategory.get(e.category)||0)+e.amount);const day=byDay.get(e.date);if(day)day.expenseAmount+=e.amount;}
  const foods=foodReport(state,from,to),balances=foodBalances(state,to);
  for(const usage of foods.daily){const day=byDay.get(usage.date);if(day)day.foodUsedKg=usage.totalKg;}
  const coffee=coffeeSummary(state,from,to);
  let dryingRecoveryPairs=0,wetSum=0,drySum=0;
  const coffeeEntries=state.coffeeEntries||[];
  const harvestById=new Map(coffeeEntries.filter(e=>e.kind==='harvest'&&e.status==='approved').map(e=>[e.id,e]));
  for(const record of coffee.rows){const day=byDay.get(record.date);if(day){if(record.kind==='harvest')day.coffeeHarvestKg+=record.quantity;if(record.kind==='drying')day.coffeeDryKg+=record.quantity;}
    if(record.kind==='drying'&&record.batchId){const harvest=harvestById.get(record.batchId);if(harvest){dryingRecoveryPairs++;wetSum+=harvest.quantity;drySum+=record.quantity;}}
  }
  const sales=state.sales.filter(s=>activeInvoice(s,to) && within(s.date,from,to));
  const byCrop=(['tea','coffee','hass'] as const).map(crop=>({crop,total:sum(sales.filter(s=>s.crop===crop).map(s=>s.total)),received:sum(sales.filter(s=>s.crop===crop).map(s=>s.received))}));
  const sectors=DAILY_TEAMS.map(team=>{const s=sectorStats[team];return{team,registered:s.registered.size,presentDays:s.presentDays,absentDays:s.absentDays,unconfirmedDays:s.unconfirmedDays,eligibleDays:s.eligibleDays,attendanceRate:s.presentDays+s.absentDays>0?100*s.presentDays/(s.presentDays+s.absentDays):null};});
  const registered=new Set([...Object.values(sectorStats)].flatMap(s=>[...s.registered])).size;
  const presentDays=sum(sectors.map(s=>s.presentDays)),absentDays=sum(sectors.map(s=>s.absentDays));
  const pendingFood = [...(state.foodEntries ?? []), ...(state.foodDailyReports ?? [])]
    .filter(e => within(e.date, from, to) && (e.status === 'pending' || e.status === 'returned')).length;
  const hass=hassSummary(state,from,to);
  const hassPayments=(state.hassTransactions || []).filter(e=>e.date<=to);
  const pendingHass=(state.hassEntries || []).filter(e=>within(e.date,from,to) && ['pending','returned'].includes(e.status)).length+
    hassPayments.filter(e=>e.status==='pending' && e.date>=from).length;
  const pendingCoffee=coffeeEntries.filter(e=>within(e.date,from,to)&&['pending','returned'].includes(e.status)).length;
  const pendingExpenses=expenses.filter(e=>!e.approvedAt).length;
  const pendingReports=days.filter(d=>!closedDays.has(d.date)&&d.date<=asOf&&!!state.weeklyPluckerStart&&d.date>=state.weeklyPluckerStart&&new Date(`${d.date}T12:00:00Z`).getUTCDay()!==0&&!reportDates.has(d.date)&&!state.deliveries.some(delivery=>delivery.date===d.date)&&state.people.some(p=>p.kind==='casual'&&p.team==='tea_pluckers'&&!!p.recruitmentWeek&&currentPerson(p,mondayOf(d.date),state)&&(p.recruitedOn||'0000')<=d.date)).length;
  const pendingReceipts=state.deliveries.filter(d=>within(d.date,from,to)&&deliveryFieldKg(d)>(receiptShares.get(d.id)?.field||0)+.0005).length;
  return {
    from,to,days:range.days,asOf,
    workforce:{registered,presentDays,absentDays,unconfirmedDays:sum(sectors.map(s=>s.unconfirmedDays)),attendanceRate:presentDays+absentDays?100*presentDays/(presentDays+absentDays):null,staffPresentDays,staffAbsentDays,staffUnmarkedDays,pluckersWorkedDays,pluckerZeroDays,completedLeafReports,sector:sectors},
    tea:{fieldKg:round(fieldKg),factoryKg:round(factoryKg),matchedFieldKg:round(matchedFieldKg),pendingKg:round(pendingKg),varianceKg:round(factoryKg-matchedFieldKg),variancePercent:matchedFieldKg?100*(factoryKg-matchedFieldKg)/matchedFieldKg:null,gainKg:round(gainKg),lossKg:round(lossKg),deliveries,receipts,reportedKg:round(reportedKg)},
    payroll:{wagesEarned,approvedWeekWages,wagesPaid,wagesOwedAllWeeks,cashReceived,cashReturned,cashBalanceAllWeeks,incompleteDailyEntries,approvedWeeks,requisitionsSubmitted,requisitionsApproved},
    cashFlow:{buyers,suppliers,byCrop:collectedByCrop},
    expenses:{approvedAmount,paidAmount,unpaidAmount:Math.max(0,approvedAmount-paidAmount),approvedCount:approvedExpenses.length,awaitingCount:pendingExpenses,byCategory:[...byCategory].map(([category,amount])=>({category,amount})).sort((a,b)=>b.amount-a.amount)},
    foods:{usedKg:foods.totalUsageKg,restockedKg:round(sum(foods.rows.map(r=>r.restockedKg))),pendingCount:pendingFood,rows:foods.rows.map(r=>({item:r.item,usedKg:r.usedKg,restockedKg:r.restockedKg,balanceKg:balances.find(b=>b.item===r.item)?.balanceKg||0,restockCost:r.restockCost}))},
    coffee:{inputTotals:coffee.inputTotals,inputCount:coffee.inputs,inputKg:coffee.inputKg,inputLitres:coffee.inputLitres,harvestedKg:coffee.harvestedKg,driedKg:coffee.driedKg,dryingRecoveryPairs,meanRecoveryPct:wetSum>0?100*drySum/wetSum:null,awaitingCount:pendingCoffee},
    hass:{harvestedKg:hass.harvestedKg,rejectedKg:hass.rejectedKg,stock:hassStockReport(state,from,to),
      paidToDirector:sum(hassPayments.filter(e=>e.status==='approved' && e.date>=from).map(e=>e.amount || 0)),
      pendingPayments:sum(hassPayments.filter(e=>e.status==='pending').map(e=>e.amount || 0))},
    sales:{recordedTotal:sum(sales.map(s=>s.total)),receivedTotal:sum(sales.map(s=>s.received)),outstandingTotal:sum(sales.map(s=>s.total-s.received)),entries:sales.length,byCrop,productionEntries:harvestRegister(state).filter(p=>within(p.date,from,to)).length},
    livestock,
    pending:{expenses:pendingExpenses,foods:pendingFood,coffee:pendingCoffee,hass:pendingHass,livestock:livestock.pending,requisitions:requisitionsSubmitted-requisitionsApproved,reports:pendingReports,factoryReceipts:pendingReceipts},
    records:{activeStaff:state.people.filter(p=>p.kind==='staff'&&p.active).length,activeAccounts:state.members.filter(m=>m.active).length,auditEvents:state.audit.filter(e=>{const time=new Date(e.at);return !Number.isNaN(time.valueOf())&&within(casualClock(time).today,from,to);}).length,workerRecruitments:state.people.filter(p=>p.kind==='casual'&&!!p.recruitmentWeek&&within(p.recruitedOn||p.recruitmentWeek,from,to)).length,wageRates:state.rates.filter(r=>within(r.effectiveFrom,from,to)).length,cashCounts:state.counts.filter(c=>within(c.date,from,to)).length},
    daily:days,series:seriesBuckets(days,range.days),
  };
}
