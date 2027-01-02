import { sectorNames, type PlanSector } from './weekly-plans';
import { money, number } from './format';
import { TEAM_LABELS, CROP_LABELS, type Role, type Team, type Crop, type AuditEvent, type EstateState, type ReturnRequest } from './types';
import { livestockUnits, movements, products, type LivestockEntry, type LivestockPrice } from './livestock';
import { animalLabel, stages } from './animals';
import { eggLabel } from './eggs';
import type { FeedLine } from './feed';

const roleLabel: Record<Role, string> = { director: 'Director', manager: 'Manager', clerk: 'Clerk', supervisor: 'Supervisor' };
const labels: Record<string, string> = {
  'person.save': 'Worker record updated',
  'casual.recruit': 'Weekly workers recruited',
  'casual.rename': 'Recruit name corrected',
  'calendar.save': 'Work calendar saved',
  'casual.mark': 'Weekly attendance changed',
  'plucker.recruit': 'Weekly pluckers recruited',
  'plucker.correctWeek': 'Plucker recruitment week corrected',
  'plucker.rename': 'Plucker name corrected',
  'plucker.saveDay': 'Daily field kilograms saved',
  'plucker.createReport': 'Final daily leaf report submitted',
  'attendance.save': 'Attendance recorded',
  'weighing.save': 'Field weighing recorded',
  'weighing.delete': 'Weighing corrected',
  'delivery.save': 'Tea dispatched',
  'receipt.save': 'Factory receipt recorded',
  'rate.save': 'Wage rate changed',
  'requisition.supplement': 'Supplementary payroll request sent to director',
  'requisition.submit': 'Pay requisition submitted for review',
  'requisition.sendDirector': 'Pay requisition sent to director',
  'requisition.return': 'Pay requisition returned for correction',
  'requisition.approve': 'Pay requisition approved',
  'requisition.cancel': 'Earlier pay requisition draft closed',
  'forecast.save': 'Saturday estimate prepared',
  'forecast.approve': 'Friday funding approved',
  'payroll.approve': 'Actual payroll approved',
  'payroll.reopen': 'Payroll reopened',
  'transfer.send': 'Mobile Money sent',
  'transfer.acknowledge': 'Mobile Money receipt reviewed',
  'transfer.resolve': 'Mobile Money discrepancy resolved',
  'transfer.reassign': 'Mobile Money custody reassigned',
  'cash.reviewReturn': 'Reserved wage cash return reviewed',
  'livestock.price': 'Livestock selling price set',
  'livestock.record': 'Livestock entry submitted',
  'livestock.review': 'Livestock entry reviewed',
  'livestock.handover': 'Livestock handover submitted',
  'livestock.receive': 'Livestock financial entry reviewed',
  'livestock.recover': 'Livestock proceeds recovered',
  'livestock.resolve': 'Livestock receipt assignment resolved',
  'transfer.withdraw': 'Wage cash withdrawn',
  'cash.save': 'Payroll cash recorded',
  'payment.save': 'Worker payment recorded',
  'count.save': 'Cash count confirmed',
  'food.save': 'Food entry recorded or corrected',
  'food.approve': 'Food entry approved',
  'food.return': 'Food entry returned for correction',
  'food.cancel': 'Unapproved food entry cancelled',
  'expense.save': 'Expense recorded or corrected',
  'expense.approve': 'Expense approved by manager',
  'expense.pay': 'Expense payment recorded',
  'plan.save':'Worker allocation draft saved',
  'plan.submit':'Worker allocation submitted',
  'plan.review':'Worker allocation reviewed',
  'plan.allocate':'Daily crew allocation revised',
  'plan.progress':'Daily work progress recorded',
  'plan.exception':'Worker allocation exception explained',
  'hass.price': 'Hass selling price set',
  'coffee.price': 'Coffee selling price set',
  'sale.review': 'Coffee sale or payment reviewed',
  'sale.save': 'Crop sale recorded',
  'sale.void': 'Crop invoice voided',
  'sale.collect': 'Buyer payment recorded',
  'receipt.print': 'Customer copy requested',
  'production.save': 'Harvest recorded',
  'member.save': 'Account access updated',
  'account.lock': 'Account locked for password change',
  'account.assign': 'Estate login assigned',
  'account.replace': 'Account holder replaced',
  'account.reset': 'Temporary password issued',
  'account.activate': 'Personal password set',
  'account.logout': 'All employee sessions ended',
  'account.suspend': 'Employee login suspended',
  'plucker.morningMark': 'Morning plucker check-in changed',
  'plucker.morningReport': 'Morning plucker register submitted',
  'foodReport.submit': 'Daily food report submitted',
  'foodReport.approve': 'Daily food report approved',
  'foodReport.return': 'Daily food report returned',
  'foodReport.cancel': 'Daily food report cancelled',
  'coffee.save': 'Coffee entry recorded or corrected',
  'coffee.approve': 'Coffee entry approved',
  'coffee.return': 'Coffee entry returned for correction',
  'coffee.cancel': 'Coffee entry cancelled',
  'hass.save': 'Hass entry recorded or corrected',
  'hass.approve': 'Hass entry approved',
  'hass.return': 'Hass entry returned for correction',
  'hass.cancel': 'Hass entry cancelled',
  'teaInput.save': 'Farm input entry recorded or corrected',
  'teaInput.approve': 'Farm input entry approved',
  'teaInput.return': 'Farm input entry returned for correction',
  'teaInput.cancel': 'Farm input entry cancelled',
  'feed.plan': 'Poultry ration set',
  'feed.save': 'Feed entry recorded or corrected',
  'feed.approve': 'Feed entry approved',
  'feed.return': 'Feed entry returned for correction',
  'feed.cancel': 'Feed entry cancelled',
};
export function activityLabel(input: string | AuditEvent) {
  const action = typeof input === 'string' ? input : input.action;
  if (typeof input !== 'string' && (action === 'cash.save' || action === 'cash.reviewReturn')) {
    const request = parseChange(input).after as Partial<ReturnRequest> | undefined;
    if (request?.movement) {
      if (request.review?.decision === 'approve') return 'Reserved wage cash return approved';
      if (request.review?.decision === 'reject') return 'Reserved wage cash return rejected';
      return 'Reserved wage cash return requested';
    }
  }
  if (typeof input !== 'string' && action.startsWith('livestock.') && parseChange(input).context?.fund==='coffee')
    return labels[action]?.replace('Livestock','Coffee') || 'Coffee handover updated';
  if (typeof input !== 'string' && action==='sale.review' && parseChange(input).after?.crop==='hass') return 'Hass sale or payment reviewed by director';
  if (typeof input !== 'string' && action==='sale.collect' && parseChange(input).after?.hassInvoice!==undefined) return 'Hass payment submitted to director';
  if (typeof input !== 'string' && action==='sale.collect' && parseChange(input).after?.kind==='payment')
    return 'Coffee payment submitted';
  return labels[action] || 'Estate record updated';
}

export function parseChange(event: AuditEvent): { before?: Record<string, unknown>; after?: Record<string, unknown>; context?: Record<string, unknown> } { try { const value = JSON.parse(event.detail); return value && typeof value === 'object' ? value : {}; } catch { return {}; } }
export const textValue = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
export function personName(state: EstateState, id: unknown) { return state.people.find(person => person.id === id)?.name || 'Estate worker'; }
const describe = (...parts: unknown[]) => parts.map(textValue).filter(Boolean).join(' · ');
const quantity = (amount: unknown, unit: unknown) => typeof amount === 'number' ? number(amount, 3) + ' ' + textValue(unit) : '';
const amountLabel = (amount: unknown) => typeof amount === 'number' ? money(amount) : '';

function livestockBrief(entry: LivestockEntry) {
  const product = entry.product;
  const units = product === 'milk' ? 'litres' : product === 'birds' ? 'birds' : 'head';
  const count = product === 'eggs' && entry.quantity != null ? eggLabel(entry.quantity) : quantity(entry.quantity, units);
  const profile = entry.profile;
  return describe(movements[entry.kind], entry.status, product && products[product],
    profile ? animalLabel(profile) : entry.animalLabel, entry.stage && stages[entry.stage],
    entry.session, count, amountLabel(entry.amount ?? entry.total ?? entry.refundTotal),
    entry.buyer, entry.reference || entry.bookLine, entry.date, entry.managerName || entry.holderName,
    entry.reason || entry.resolution || entry.note);
}

export function auditBrief(event: AuditEvent, state: EstateState) {
  const change = parseChange(event);
  const row = change.after || change.before || {};
  const context = change.context || {};
  const value = Number(context.amount ?? row.amount ?? row.total ?? 0);
  const labelTeam = TEAM_LABELS[row.team as Team] || '';
  const reference = textValue(context.reference || row.reference);
  if (!change.after && !change.before) return event.detail || activityLabel(event);
  switch (event.action) {
    case 'person.save': return `${textValue(row.name)} · ${textValue(row.workerNo)} · ${row.active ? 'active' : 'inactive'}`;
    case 'casual.recruit':
    case 'plucker.recruit': {
      const recruits = Array.isArray(change.after) ? change.after : [];
      const names = recruits.map((p: { workerNo?: string; name?: string }) => `${textValue(p.workerNo)} · ${textValue(p.name)}`).join('; ');
      return `${names || `${recruits.length} worker(s)`} · ${event.action === 'plucker.recruit' ? TEAM_LABELS.tea_pluckers : TEAM_LABELS[context.team as Team] || ''} · week of ${textValue(context.weekStart)}`;
    }
    case 'plucker.correctWeek': return `${textValue(row.name)} · ${textValue(change.before?.workerNo)} (${textValue(change.before?.recruitmentWeek)}) → ${textValue(row.workerNo)} (${textValue(row.recruitmentWeek)}) · ${textValue(context.reason)}`;
    case 'plucker.rename':
    case 'casual.rename': return `${textValue(row.workerNo)} · ${textValue(change.before?.name)} → ${textValue(row.name)} · ${textValue(context.reason)}`;
    case 'transfer.reassign':
      return describe(reference, textValue(change.before?.managerName) + ' → ' + textValue(row.managerName),
        amountLabel(row.amount), context.weekStart, Array.isArray(row.assignments) && row.assignments.at(-1)?.note);
    case 'transfer.send':
    case 'transfer.acknowledge':
    case 'transfer.resolve': {
      const plan = row.withdrawal as {fee:number; tax:number} | undefined;
      const charge = plan ? plan.fee + plan.tax : 0;
      const receipt = row.confirmation as { amount:number; withdrawalCharge?:number } | undefined;
      const report = row.report as { amount:number } | undefined;
      return textValue(row.reference) + ' · Sent ' + money(Number(row.amount) + charge) +
        (charge ? ' including ' + money(charge) + ' for withdrawal' : '') +
        (receipt ? ' · Received ' + money(receipt.amount + (receipt.withdrawalCharge ?? 0)) :
          report ? ' · Reported ' + money(report.amount) : '') + ' · week of ' + textValue(context.weekStart);
    }
    case 'transfer.withdraw': return `${textValue(row.reference)} · ${money(Number(row.amount))} · week of ${textValue(context.weekStart)}`;
    case 'calendar.save': return `Week of ${textValue(context.weekStart)} · ${Array.isArray(row.days) ? row.days.filter(d => d === 'work').length : 0} working days`;
    case 'casual.mark':
    case 'attendance.save': return `${personName(state, row.personId)} · ${textValue(row.date)} · ${textValue(row.status).replaceAll('_', ' ')}`;
    case 'weighing.save': return `${personName(state, row.workerId)} · ${number(Number(row.kg || 0), 3)} kg · ${textValue(row.round)} · ${textValue(row.date)}`;
    case 'weighing.delete': return `${personName(state, row.workerId)} · ${number(Number(row.kg || 0), 3)} kg removed${context.reason ? ` · ${textValue(context.reason)}` : ''}`;
    case 'plucker.morningMark':
      return describe(personName(state, row.personId), row.present ? 'Checked in' : 'Check-in cleared', row.date, context.localTime);
    case 'plucker.morningReport':
      return describe(row.date, row.presentCount + ' of ' + (Array.isArray(row.rows) ? row.rows.length : '—') + ' checked in',
        row.source, row.submittedAfterCutoff && 'Submitted after cutoff');
    case 'plucker.saveDay': {
      const weights = Array.isArray(row) ? row : [];
      const kg = weights.reduce((sum, entry) => sum + (entry.weighing?.kg ?? 0), 0);
      return describe(context.date, weights.length + ' entries', quantity(kg, 'kg'));
    }
    case 'plucker.createReport': { const report = row.report as { date?: string; totalKg?: number; rows?: unknown[] } | undefined; return `${textValue(report?.date || context.date)} · ${number(report?.totalKg ?? 0, 3)} kg · ${report?.rows?.length ?? 0} pluckers · field figure locked`; }
    case 'delivery.save': return `${textValue(row.code)} · ${textValue(row.factory)} · ${textValue(row.date)}`;
    case 'receipt.save': return `${textValue(row.number)} · ${number(Number(row.factoryKg || 0), 3)} measured factory kg`;
    case 'rate.save': return `${labelTeam} · ${money(Number(row.amount || 0))}/${row.team === 'tea_pluckers' ? 'kg' : 'day'} from ${textValue(row.effectiveFrom)}`;
    case 'requisition.supplement': return `${money(Number(row.total))} requested for approved wages`;
    case 'requisition.submit':
    case 'requisition.approve':
    case 'requisition.sendDirector':
    case 'requisition.return':
    case 'requisition.cancel':
      return describe(amountLabel(row.total), 'Week of ' + textValue(context.weekStart || row.weekStart),
        row.paymentDate && 'Payday ' + textValue(row.paymentDate), row.returnReason || row.cancellationReason);
    case 'forecast.save': return `Saturday forecast quantities updated${context.weekStart ? ` · week of ${textValue(context.weekStart)}` : ''}`;
    case 'forecast.approve': return `${money(value)} funding estimate approved`;
    case 'payroll.approve': return `${money(value)} actual wages approved`;
    case 'payroll.reopen': return `Unpaid payroll reopened${context.reason ? ` · ${textValue(context.reason)}` : ''}`;
    case 'cash.save':
    case 'cash.reviewReturn': {
      const { movement, review } = row as Partial<ReturnRequest>;
      if (movement) {
        const status = review?.decision === 'approve' ? 'Cash return approved' :
          review?.decision === 'reject' ? 'Cash return rejected' : 'Cash return awaiting approval';
        return describe(status, amountLabel(movement.amount), personName(state, movement.managerId),
          movement.reference, movement.date, review?.note || movement.reason);
      }
      return describe(row.type === 'return' ? 'Cash returned' : 'Cash received', amountLabel(row.amount),
        personName(state, row.managerId), reference, row.date, row.reason);
    }
    case 'payment.save': return `${personName(state, row.workerId)} · ${money(value)} paid by ${personName(state, row.managerId)}`;
    case 'count.save': return `${money(Number(row.amount || 0))} counted · ${money(Number(row.difference || 0))} difference`;
    case 'coffee.save': case 'coffee.approve': case 'coffee.return': case 'coffee.cancel':
    case 'hass.save': case 'hass.approve': case 'hass.return': case 'hass.cancel':
    case 'teaInput.save': case 'teaInput.approve': case 'teaInput.return': case 'teaInput.cancel':
      return describe(row.kind, row.item || row.product, quantity(row.quantity, row.unit), row.block,
        reference, row.date, row.status, row.reviewNote);
    case 'feed.plan': return describe(row.stage, row.product, quantity(row.grams, 'g per bird daily'),
      Array.isArray(row.sessions) && row.sessions.join(', '), row.effectiveFrom);
    case 'feed.save': case 'feed.approve': case 'feed.return': case 'feed.cancel': {
      const lines: FeedLine[] = Array.isArray(row.lines) ? row.lines : [];
      return describe(row.kind, row.batchLabel, row.session, row.status, reference, row.date, row.supplier, row.explanation,
        row.kind === 'purchase' && amountLabel(row.total),
        lines.map(line => describe(line.product, quantity(line.kg, 'kg'))).join(', '), row.reviewNote);
    }
    case 'foodReport.submit': case 'foodReport.approve': case 'foodReport.return': case 'foodReport.cancel': {
      const issued = row.issuedKg as Record<string, number> | undefined;
      return describe(row.date, row.status, textValue(row.totalPeople) + ' people', row.source,
        ...Object.entries(issued ?? {}).map(([item, kg]) => item + ' ' + quantity(kg, 'kg')), row.reviewNote);
    }
    case 'livestock.price': {
      const price = row as unknown as LivestockPrice;
      const unit = price.product === 'eggs' && !price.priceUnit ? 'egg' : livestockUnits[price.product];
      return describe(products[price.product], price.animalLabel, price.unitPrice == null ? 'Standard price restored' :
        money(price.unitPrice) + ' per ' + unit, 'From ' + price.effectiveFrom, price.note);
    }
    case 'livestock.record': case 'livestock.review': case 'livestock.handover': case 'livestock.receive':
    case 'livestock.recover': case 'livestock.resolve':
      return livestockBrief(row as unknown as LivestockEntry);
    case 'food.save':
    case 'food.approve':
    case 'food.return':
    case 'food.cancel': return `${textValue(row.item)} · ${textValue(row.kind)} · ${number(Number(row.quantityKg || 0), 3)} kg · ${textValue(row.date)} · ${textValue(row.status)}${context.reason ? ` · ${textValue(context.reason)}` : ''}`;
    case 'expense.approve': return `${textValue(row.description)} · ${money(Number(row.amount || 0))} · Approved by ${textValue(row.approvedByName)}`;
    case 'expense.save': return `${textValue(row.description)} · ${money(Number(row.amount || 0))} · ${textValue(row.supplier)}`;
    case 'expense.pay': return `${textValue(row.supplier)} · ${money(value)} paid on ${textValue(context.date)}${reference ? ` · ${reference}` : ''}`;
    case 'receipt.print': return textValue(row.reference);
    case 'sale.void': return textValue(row.reference) + ' · ' + textValue((row.voided as {reason?:string})?.reason);
    case 'plan.save': case 'plan.submit': case 'plan.review': case 'plan.progress': case 'plan.allocate': case 'plan.exception': {
      const record=row.record as Record<string,unknown> | undefined;
      return describe(sectorNames[row.sector as PlanSector],row.workDate || row.weekStart,record?.supervisor,record?.reference,
        context.decision,record?.status,record?.feedback || record?.correction || record?.reason || record?.amendment || record?.note);
    }
    case 'hass.price':
    case 'coffee.price': return textValue(row.product) + ' · ' + money(Number(row.price)) + ' per ' + textValue(row.unit);
    case 'sale.review': return [row.buyer, context.decision, money(Number(context.amount || 0)), context.reference, context.reason].filter(Boolean).join(' · ');
    case 'sale.save': return `${textValue(row.buyer)} · ${textValue(row.product)} · ${money(Number(row.total || 0))}`;
    case 'sale.collect': if (row.kind === 'payment') return textValue(row.buyer) + ' · ' + money(Number(row.amount)) + (row.hassInvoice!==undefined?' awaiting director confirmation':' awaiting manager confirmation');
      return `${textValue(row.buyer)} · ${money(value)} received on ${textValue(context.date)}${reference ? ` · ${reference}` : ''}`;
    case 'production.save': return `${CROP_LABELS[row.crop as Crop] || 'Crop'} · ${number(Number(row.quantity || 0), 3)} ${textValue(row.unit)} · ${textValue(row.block)}`;
    case 'member.save': return `${textValue(row.name)} · ${Array.isArray(row.roles) ? row.roles.map(role => roleLabel[role as Role] || role).join(', ') : ''} · ${row.active ? 'active' : 'inactive'}`;
    default: return 'Estate record saved. Open details to review the recorded change.';
  }
}

const localDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit',
});
const localTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

// Only use the events in the server's role-filtered snapshot, including for the user picker.
export function auditRows(state: EstateState, month?: string) {
  return state.audit.flatMap(event => {
    const time = Date.parse(event.at);
    const date = Number.isFinite(time) ? localDay.format(time) : '';
    if (month && date.slice(0, 7) !== month) return [];
    return [{ event, date, when: date ? localTime.format(time) : 'Unknown date',
      label: activityLabel(event), summary: auditBrief(event, state) }];
  }).sort((a,b) => b.event.at.localeCompare(a.event.at));
}

export function filterAudit(rows: ReturnType<typeof auditRows>, filters: {
  search?: string; actorId?: string; from?: string; to?: string;
}) {
  const query = filters.search?.trim().toLowerCase();
  return rows.filter(({ event, date, when, label, summary }) => {
    if (filters.actorId && event.actorId !== filters.actorId) return false;
    if ((filters.from && date < filters.from) || (filters.to && (!date || date > filters.to))) return false;
    if (!query) return true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(query)) return date === query;
    return [when, date, event.actor, event.action, label, summary, event.detail]
      .some(value => value.toLowerCase().includes(query));
  });
}

export function monthlyAuditCsv(state: EstateState, month: string) {
  return [['Recorded time (UTC)', 'Actor', 'Action', 'Summary', 'Full change details', 'Recorded time (Kampala)'],
    ...auditRows(state, month).map(({event, when, label, summary}) =>
      [event.at, event.actor, label, summary, event.detail, when])];
}
