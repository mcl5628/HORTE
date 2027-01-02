export const TEAMS = ['tea_pluckers', 'tea_casuals', 'coffee', 'hass'] as const;
export type Team = typeof TEAMS[number];
export type StoreSection = 'crops' | 'feeds' | 'foods';
export type Crop = 'tea' | 'coffee' | 'hass';
export type Role = 'director' | 'manager' | 'clerk' | 'supervisor';
export type AttendanceStatus = 'present' | 'no_work' | 'absent' | 'leave' | 'off' | 'official';
export const TEAM_LABELS: Record<Team, string> = { tea_pluckers: 'Tea pluckers', tea_casuals: 'Tea shamba', coffee: 'Coffee', hass: 'Hass avocado' };
export const CROP_LABELS: Record<Crop, string> = { tea: 'Tea', coffee: 'Coffee', hass: 'Hass avocado' };
export interface Person { id: string; workerNo: string; name: string; kind: 'casual' | 'staff'; team: Team; staffRole?: string; phone?: string; active: boolean; notes?: string; recruitmentWeek?: string; recruitmentSequence?: number; recruitedOn?: string; }
export interface Attendance { id: string; personId: string; date: string; team: Team; status: AttendanceStatus; source: string; notes?: string; }
export interface Weighing { id: string; workerId: string; date: string; round: string; kg: number; block: string; source: string; }
export interface WageRate { id: string; createdByName?: string; team: Team; amount: number; effectiveFrom: string; reason: string; createdAt: string; createdBy: string; }
export interface Allocation { weighingId: string; kg: number; }
export interface Delivery { id: string; code: string; date: string; factory: string; transporter: string; vehicle: string; allocations: Allocation[]; notes?: string; }
export interface DailyPluckingReport { id: string; date: string; weekStart: string; deliveryId: string; totalKg: number; rows: { workerId: string; workerNo: string; name: string; kg: number }[]; source: string; createdAt: string; createdBy: string; createdByName: string; }
export interface MorningPluckerMark { id: string; personId: string; date: string; weekStart: string; present: boolean; markedAt: string; markedBy: string; }
/** Frozen morning attendance for food planning. Independent of the later leaf report. */
export interface MorningPluckerReport { id: string; date: string; weekStart: string; rows: { workerId: string; workerNo: string; name: string; present: boolean }[]; presentCount: number; source: string; createdAt: string; createdBy: string; createdByName: string; submittedAfterCutoff: boolean; }

export interface ReceiptCoverage { deliveryId: string; fieldKg: number; }
export interface FactoryReceipt { id: string; number: string; date: string; receivedDate: string; factoryKg: number; billableKg: number | null; coverage: ReceiptCoverage[]; attachmentId?: string; notes?: string; }
export interface DailyEarning { date: string; quantity: number | null; rate: number | null; amount: number | null; status: string; team: Team; }
export interface PayrollRow { workerId: string; workerNo: string; name: string; team: Team; unit: 'kg' | 'day'; daily: DailyEarning[]; quantity: number; gross: number; missingRates: number; missingDays: number; }
export interface Forecast { id: string; approvedAt: string; approvedBy: string; quantities: Record<Team, number>; monFri: number; saturday: number; total: number; rates: Record<Team, number>; }
export interface FinalPayroll { id: string; approvedAt: string; approvedBy: string; rows: PayrollRow[]; total: number; paymentDate?: string; }
export interface RequisitionDay { date: string; team: Team; registered: number; eligible: number; present: number | null; absent: number | null; notRecruited: number; kg: number | null; actualWages: number | null; status: 'actual' | 'awaiting_report' | 'estimate_day' | 'no_workers'; }
export interface RequisitionLeafEstimate { date: string; kg: number; rate: number | null; amount: number; }
export interface RequisitionCasualEstimate { team: Team; registered: number; rate: number; amount: number; }
export interface RequisitionExpense { expense: Expense; requested: number; carryReason?: string; }
/** Each day's actual wages are claimed at most once, including supplementary requests. */
export interface RequisitionWageLine { workerId: string; workerNo: string; workerName: string; team: Team; date: string; quantity: number; rate: number; amount: number; }

/** Frozen reconciliation at the time the manager requested extra wage funds. */
export interface PayrollSupplement {
  originalId: string; payrollId: string;
  planned: number; approved: number; plannedKg: number; actualKg: number;
  plannedLeaf: number; actualLeaf: number;
  paid: number; cash: number; mobile: number; pending: number; outstanding: number;
  previouslyRequested: number; amount: number;
}
export interface RequisitionSnapshot {
  payrollSupplement?: PayrollSupplement;
  weekStart: string;
  cutoffDate?: string;
  /** Present only on requests prepared the morning before payment. */
  paymentDate?: string;
  kind?: 'regular' | 'supplementary';
  wageLines?: RequisitionWageLine[];
  days: RequisitionDay[];
  leafEstimates: RequisitionLeafEstimate[];
  casualEstimates: RequisitionCasualEstimate[];
  expenses: RequisitionExpense[];
  staff: {date: string; present: number; absent: number; leave: number; official: number; off: number; unmarked: number}[];
  actualCasual: number;
  actualLeaf: number;
  estimatedLeaf: number;
  estimatedCasual: number;
  wages: number;
  wageCashHeld: number;
  wageRequest: number;
  expenseTotal: number;
  total: number;
}
export interface PayRequisition extends RequisitionSnapshot { id: string; directorSubmittedAt?: string; directorSubmittedBy?: string; directorSubmittedByEmail?: string; directorSubmittedByName?: string; returnedAt?: string; returnedBy?: string; returnedByName?: string; returnReason?: string; submittedAt: string; submittedBy: string; submittedByName: string; approvedAt?: string; approvedBy?: string; approvedByName?: string; cancelledAt?: string; cancelledBy?: string; cancelledByName?: string; cancellationReason?: string; }
export type CalendarDay = 'work' | 'holiday' | 'closed';
/** Monday through Saturday in order. Sunday is always off duty. */
export interface WorkCalendar { days: CalendarDay[]; }
export interface MobileTransfer {
  id: string; requestId?: string; managerEmail?: string; network: 'MTN' | 'Airtel'; phone: string; reference: string;
  sentAt: string; recordedAt: string; sentBy: string; sentByName: string; managerId: string; managerName: string;
  amount: number; wages: number; note?: string; attachmentId?: string;
  // amount is the funded principal. The manager acknowledges the gross wallet credit.
  withdrawal?: { cash: number[]; fee: number; tax: number; tariff: string };
  report?: TransferReport;
  previousReports?: TransferReport[];
  assignments?: { previousId: string; previousName: string; by: string; name: string; at: string; note: string }[];
  excessReturn?: { amount: number; reference: string };
  confirmation?: { amount: number; wages: number; withdrawalCharge?: number; at: string; by: string; name: string };
  resolution?: { at: string; by: string; name: string; note: string };
}
export interface TransferReport { amount: number; note: string; at: string; by: string; name: string }
export interface ReturnRequest {
  movement: CashMovement;
  requestedAt: string;
  requestedByName: string;
  review?: { decision: 'approve' | 'reject'; by: string; name: string; at: string; note: string };
}
export interface PayrollWeek { weekStart: string; returnRequests?: ReturnRequest[]; transfers?: MobileTransfer[]; calendar?: WorkCalendar; quantities: Record<Team, number>; forecasts: Forecast[]; final: FinalPayroll | null; finalHistory: FinalPayroll[]; requisition?: PayRequisition; requisitions?: PayRequisition[]; }
export interface CashMovement { id: string; reason?: string; transferId?: string; weekStart: string; type: 'receipt' | 'return'; date: string; amount: number; managerId: string; reference: string; recordedBy: string; }
export interface WagePayment { id: string; weekStart: string; workerId: string; date: string; amount: number; managerId: string; acknowledgement: string; recordedBy: string; }
export interface CashCount { id: string; weekStart: string; date: string; amount: number; expected: number; difference: number; managerId: string; notes: string; recordedBy: string; }
export interface Expense { id: string; date: string; crop: Crop | 'shared'; category: 'fuel' | 'transport' | 'mowing' | 'inputs' | 'maintenance' | 'other'; asset: string; supplier: string; description: string; amount: number; paid: number; reference: string; deliveryId?: string; attachmentId?: string; recordedAt?: string; recordedBy?: string; recordedByName?: string; updatedAt?: string; updatedBy?: string; updatedByName?: string; version?: string; approvedAt?: string; approvedBy?: string; approvedByName?: string;
}
export type FoodItem = 'beans' | 'posho' | 'salt';
export type FoodEntryKind = 'opening' | 'restock' | 'usage';
export type FoodEntryStatus = 'pending' | 'approved' | 'returned' | 'cancelled';
export interface FoodEntry {
  id: string; item: FoodItem; kind: FoodEntryKind; date: string; quantityKg: number; source: string; reportId?: string;
  supplier?: string; recipient?: string; meal?: string; peopleServed?: number; totalCost?: number; notes?: string;
  status: FoodEntryStatus; version: string; recordedAt: string; recordedBy: string; recordedByName: string;
  updatedAt?: string; updatedBy?: string; updatedByName?: string;
  approvedAt?: string; approvedBy?: string; approvedByName?: string;
  reviewNote?: string; reviewedAt?: string; reviewedBy?: string; reviewedByName?: string;
  cancelledAt?: string; cancelledBy?: string; cancelledByName?: string;
}
/** One frozen daily food report: the manager approves the recorded quantities together. */
export interface FoodDailyReport {
  id: string; date: string; weekStart: string; status: FoodEntryStatus; version: string;
  staffPresent: number; pluckersPresent: number; totalPeople: number;
  roundPosho?: boolean;
  roundBeans?: boolean;
  recommendedKg: Record<FoodItem, number>; issuedKg: Record<FoodItem, number>;
  morningReportId?: string; noPluckingOverride: boolean;
  source: string; notes?: string; adjustmentReason?: string;
  lateReason?: string; unmarkedStaff?: number;
  recordedAt: string; recordedBy: string; recordedByName: string; submittedAt: string;
  updatedAt?: string; updatedBy?: string; updatedByName?: string;
  approvedAt?: string; approvedBy?: string; approvedByName?: string; issuedEntryIds?: string[];
  reviewedAt?: string; reviewedBy?: string; reviewNote?: string;
  cancelledAt?: string; cancelledBy?: string;
}
export interface CoffeeEntry {
  stockLinked?: boolean;
  id: string; kind: 'input' | 'harvest' | 'drying'; date: string; item: string; block: string; quantity: number; unit: TeaInputEntry['unit']; reference: string;
  supplier?: string; batchId?: string; inputMethod?: string; inputCategory?: string; productBatch?: string; areaAcres?: number; harvestForm?: string; dryingMethod?: string; bags?: number; moisturePct?: number; storage?: string; notes?: string;
  status: 'pending' | 'approved' | 'returned' | 'cancelled'; version: string; recordedAt: string; recordedBy: string; recordedByName: string;
  updatedAt?: string; updatedBy?: string; updatedByName?: string; approvedAt?: string; approvedBy?: string; approvedByName?: string;
  reviewNote?: string; reviewedAt?: string; reviewedBy?: string;
}
export interface HassEntry {
  stockLinked?: boolean;
  id: string; kind: 'input' | 'harvest'; date: string; block: string; item: string; quantity: number;
  unit: 'kg' | 'litres' | 'pieces' | 'bags'; reference: string;
  inputCategory?: string; supplier?: string; productBatch?: string; applicationMethod?: string; areaAcres?: number;
  grade?: string; variety?: string; fruitCount?: number; crates?: number; destination?: string; notes?: string;
  status: 'pending' | 'approved' | 'returned' | 'cancelled'; version: string;
  recordedAt: string; recordedBy: string; recordedByName: string;
  updatedAt?: string; updatedBy?: string; updatedByName?: string;
  approvedAt?: string; approvedBy?: string; approvedByName?: string;
  reviewNote?: string; reviewedAt?: string; reviewedBy?: string;
  cancelledAt?: string; cancelledBy?: string;
}
/** The original SQLite collection holds shared receipts, assignments and Tea applications. */
export interface TeaInputEntry {
  repeatReason?: string; repeatConfirmed?: boolean;
  fields?: Crop[];
  field?: Crop;
  id: string; kind: 'opening' | 'restock' | 'application' | 'assignment'; date: string; category: 'Chemical' | 'Fertilizer' | 'Organic manure' | 'Other' | 'Irrigation' | 'Seedlings';
  product: string; unit: 'kg' | 'litres' | 'bags' | 'pieces'; quantity: number; block: string; reference: string;
  supplier?: string; productBatch?: string; applicationMethod?: string; purpose?: string; areaAcres?: number; reorderAt?: number; notes?: string;
  status: 'pending' | 'approved' | 'returned' | 'cancelled'; version: string;
  recordedAt: string; recordedBy: string; recordedByName: string; updatedAt?: string; updatedBy?: string; updatedByName?: string;
  approvedAt?: string; approvedBy?: string; approvedByName?: string; reviewNote?: string; reviewedAt?: string; reviewedBy?: string; reviewedByName?: string;
  cancelledAt?: string; cancelledBy?: string;
}
export interface CropPrice {
  id:string; product:string; unit:string; price:number; effectiveFrom:string;
  sequence:number; recordedAt:string; recordedBy:string; recordedName:string;
}
export interface Sale {
  coffeeStatus?: 'pending' | 'approved' | 'rejected';
  coffeePriceId?:string;
  hassStatus?: 'pending' | 'approved' | 'rejected';
  hassPriceId?:string;
  approvedByName?:string;
  rejectionReason?:string;
  id: string; date: string; originalDate?: string; crop: Crop; buyer: string; buyerPhone?: string; buyerAddress?: string; product: string; quantity: number; unit: string; price: number; total: number; received: number; reference: string; receiptId?: string; receiptSerial?: number; issuedBy?: string;
  voided?: { at:string; by:string; name:string; reason:string };
}
export interface Production { id: string; date: string; crop: Crop; block: string; quantity: number; unit: string; grade: string; notes: string; }
export interface AuditEvent { id: string; at: string; actor: string; actorId: string; action: string; detail: string; }
export interface Member {
  /** Business records use the employee assignment ID. Managed seats separately pin the Supabase login. */
  authUserId?: string; loginId?: string; email: string; name: string; roles: Role[]; team?: Team; active: boolean; accessSince?: number;
  assignedAt?: string; temporaryUntil?: number; changingSince?: number;
}
export interface EstateState { weeklyPlans?: import('./weekly-plans').WeeklyPlan[]; schemaVersion: number; weeklyCasualStart?: string; weeklyPluckerStart?: string; people: Person[]; attendance: Attendance[]; weighings: Weighing[]; rates: WageRate[]; deliveries: Delivery[]; dailyPluckingReports?: DailyPluckingReport[]; morningPluckerMarks?: MorningPluckerMark[]; morningPluckerReports?: MorningPluckerReport[]; receipts: FactoryReceipt[]; weeks: PayrollWeek[]; cash: CashMovement[]; payments: WagePayment[]; counts: CashCount[]; expenses: Expense[]; foodEntries?: FoodEntry[]; foodDailyReports?: FoodDailyReport[]; coffeeEntries?: CoffeeEntry[]; coffeePrices?: CropPrice[]; hassPrices?: CropPrice[]; hassTransactions?: import('./livestock').LivestockEntry[]; coffeeTransactions?: import('./livestock').LivestockEntry[]; hassEntries?: HassEntry[]; livestockPrices?: import('./livestock').LivestockPrice[]; livestockEntries?: import('./livestock').LivestockEntry[]; feedPlans?: import('./feed').FeedPlan[]; feedEntries?: import('./feed').FeedEntry[]; teaInputEntries?: TeaInputEntry[]; sales: Sale[]; production: Production[]; audit: AuditEvent[]; members: Member[]; }
export interface Actor { online?: boolean; managed?: boolean; id: string; name: string; email: string; roles: Role[]; team?: Team; isOwner?: boolean; today?: string; }
export interface Action { type: string; payload: Record<string, unknown>; }
export type Dispatch = (type: string, payload?: Record<string, unknown>) => Promise<boolean>;
export interface PageProps { state: EstateState; actor: Actor; dispatch: Dispatch; busy: boolean; weekStart: string; setWeekStart: (week: string) => void; selectedDate: string; setSelectedDate: (date: string) => void; notify: (message: string, kind?: 'success' | 'error') => void; recordId?: string; initialRecordWeek?: string; }

