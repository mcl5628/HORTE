'use client';
import { ApprovedPlanCosts } from './weekly-plans';
import { SupplementSummary } from './supplement-summary';
import { calendarSchedule } from '@/lib/work-calendar';
import { useEffect, useMemo, useState } from 'react';
import { ArchiveX, Download, FileCheck2, Send, RotateCcw, ClipboardList } from 'lucide-react';
import type { PageProps, RequisitionSnapshot, PayRequisition } from '@/lib/types';
import { summarizeRequisition, workLabel } from '@/lib/requisition-summary';
import { TEAM_LABELS } from '@/lib/types';
import {
  availableRequisitionExpenses,
  canCancelPreviousRequisition,
  getWeek,
  previewRequisition,
  fundedPaymentDate,
  requisitionExpired,
  requisitionWindow,
  requisitionsForWeek,
  transferRoom,
} from '@/lib/domain';
import { addDays, hasRole, money, number, prettyDate } from '@/lib/format';
import { ATTENDANCE_CUTOFF, casualClock } from '@/lib/casual-register';
import { Badge, Button, Field, Help, Input, Panel } from './ui';

const fmt = (value?: string) =>
  value
    ? new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Africa/Kampala',
      }).format(new Date(value))
    : '—';
const dayLabel = (date: string) => prettyDate(date, {weekday: 'long', day: 'numeric', month: 'short', year: 'numeric'});
const status = (req: PayRequisition) =>
  req.cancelledAt
    ? 'Closed draft'
    : req.returnedAt
      ? 'Returned for correction'
      : req.directorSubmittedAt
        ? 'Submitted to director'
        : req.approvedAt
          ? 'Manager approved · awaiting submission'
          : 'Awaiting manager approval';
const tone = (req: PayRequisition): 'green' | 'amber' | 'blue' | 'neutral' =>
  req.directorSubmittedAt
    ? 'green'
    : req.returnedAt || req.cancelledAt
      ? 'neutral'
      : req.approvedAt
        ? 'blue'
        : 'amber';

function RequisitionSummary({ report, preview = false }: { report: RequisitionSnapshot; preview?: boolean }) {
  const summary = useMemo(() => summarizeRequisition(report), [report]);
  if (report.payrollSupplement) return <SupplementSummary basis={report.payrollSupplement}/>;
  const legacy = !report.cutoffDate;
  return (
    <div className="req-summary">
      <div className="req-heading">
        <div>
          <div className="eyebrow">
            {preview
              ? 'Preview'
              : legacy
                ? 'Historical estimate'
                : report.kind === 'supplementary'
                  ? 'Supplementary request'
                  : 'Weekly request'}{' '}
            · {report.paymentDate ? 'Request day' : 'Through'} {prettyDate(report.cutoffDate || addDays(report.weekStart, 4))}
          </div>
          <h3>{legacy ? 'Recorded wages and estimates' : report.paymentDate ? 'Recorded wages by team' : 'Wages by team'}</h3>
        </div>
        {!legacy && (
          <p>
            {number(summary.workers)} {summary.workers === 1 ? 'worker' : 'workers'} · {number(summary.casualDays)}{' '}
            casual {summary.casualDays === 1 ? 'day' : 'days'} · {number(summary.fieldKg, 3)} kg
          </p>
        )}
      </div>
      {legacy ? (
        <dl className="req-breakdown">
          <div>
            <dt>Recorded casual wages</dt>
            <dd>{money(report.actualCasual)}</dd>
          </div>
          <div>
            <dt>Recorded plucking wages</dt>
            <dd>{money(report.actualLeaf)}</dd>
          </div>
          <div>
            <dt>Estimated casual wages</dt>
            <dd>{money(report.estimatedCasual)}</dd>
          </div>
          <div>
            <dt>Estimated plucking wages</dt>
            <dd>{money(report.estimatedLeaf)}</dd>
          </div>
        </dl>
      ) : !summary.workers ? (
        <p className="muted">No recorded wages in this request.</p>
      ) : (
        <table className="data-table req-teams" aria-label="Wages by team">
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th scope="col">Workers</th>
              <th scope="col">Work claimed</th>
              <th scope="col">Rate (UGX)</th>
              <th scope="col">Wages (UGX)</th>
            </tr>
          </thead>
          <tbody>
            {summary.teams.map((row) => (
              <tr key={row.team}>
                <th scope="row">{TEAM_LABELS[row.team]}</th>
                <td data-label="Workers">{number(row.workers)}</td>
                <td data-label="Work claimed">{workLabel(row)}</td>
                <td data-label="Rate (UGX)">{row.rate}</td>
                <td data-label="Wages (UGX)">
                  <strong>{number(row.wages, 0)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {report.paymentDate && <div className="stack">
        <h3>Payment day · {dayLabel(report.paymentDate)}</h3>
        {summary.estimates.length > 0 && <>
          <p className="muted">Estimates assume every registered casual works on payment day. Final pay uses actual attendance and field kilograms.</p>
          <table className="data-table req-teams" aria-label="Funding estimates">
            <thead><tr>
              <th scope="col">Estimate</th><th scope="col">Date</th><th scope="col">Quantity</th>
              <th scope="col">Rate (UGX)</th><th scope="col">Wages (UGX)</th>
            </tr></thead>
            <tbody>{summary.estimates.map(e => <tr key={e.label}>
              <th scope="row">{e.label}</th>
              <td data-label="Date">{e.date}</td><td data-label="Quantity">{e.quantity}</td>
              <td data-label="Rate (UGX)">{e.rate}</td><td data-label="Wages (UGX)"><strong>{number(e.amount, 0)}</strong></td>
            </tr>)}</tbody>
          </table>
        </>}
      </div>}
      {report.kind === 'supplementary' && (
        <p className="muted">Wages include only work left out of earlier requests.</p>
      )}
      <div className="req-funding">
        <dl className="req-breakdown">
          {summary.funding.map(([label, amount]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{money(amount)}</dd>
            </div>
          ))}
        </dl>
        <div className="req-total">
          <span>Funding requested</span>
          <strong>{money(report.total)}</strong>
          <span>Wage funding plus approved expenses</span>
        </div>
      </div>
      {!preview && report.expenses.length > 0 && (
        <details className="req-details">
          <summary>
            Expense details ({report.expenses.length}) · {money(report.expenseTotal)}
          </summary>
          {report.expenses.map(({ expense: e, requested, carryReason }) => (
            <div className="requisition-expense" key={e.id}>
              <strong>
                {prettyDate(e.date)} · {e.category} · {e.supplier} · {money(requested)}
              </strong>
              <span>{e.description}</span>
              <small>
                {e.crop} · {e.asset || 'No asset'} · Ref. {e.reference || 'Not supplied'}
                {e.attachmentId ? ' · Receipt attached' : ''}
              </small>
              {carryReason && (
                <Help>
                  <strong>Earlier expense</strong> · {carryReason}
                </Help>
              )}
            </div>
          ))}
        </details>
      )}
      {!legacy && (
        <details className="req-details">
          <summary>Attendance for the week through {prettyDate(report.cutoffDate!)}</summary>
          <p>{summary.attendance}</p>
          <p>Staff days · {summary.staff}</p>
        </details>
      )}
    </div>
  );
}


export function PayRequisition(props: PageProps & { onTransfers?: (requestId: string) => void }) {
  const { state, actor, weekStart, busy, dispatch, notify } = props;
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  const { today, minutes } = casualClock(clock);
  const [requestKg, setRequestKg] = useState('');
  const [paymentKg, setPaymentKg] = useState('');
  const week = getWeek(state, weekStart);
  const schedule = week.calendar && calendarSchedule(weekStart, week.calendar);
  const paymentDate = schedule?.paymentDate ?? addDays(today, 1);
  const requests = useMemo(() => requisitionsForWeek(week), [week]);
  const [chosenId, setChosenId] = useState('');
  const director = hasRole(actor, 'director');
  const clerk = !director && hasRole(actor, 'clerk'),
    manager = !director && hasRole(actor, 'manager');
  const lastActive = requests.filter(r => !r.cancelledAt && !r.returnedAt && !requisitionExpired(r, clock)).at(-1);
  const fundedDate = fundedPaymentDate(week);
  const open = requisitionWindow(weekStart, clock, week.calendar) && !week.final;
  const expenses = useMemo(
    () => open && clerk ? availableRequisitionExpenses(state, weekStart, today, clock) : [],
    [state, weekStart, today, clock, open, clerk],
  );
  const canPrepare = clerk && open && !lastActive && !fundedDate;
  const selectedRequest = requests.find((r) => r.id === chosenId) || (canPrepare ? undefined : requests.at(-1));
  const preparing = canPrepare && !selectedRequest;
  const latest = requests.at(-1);
  const [selected, setSelected] = useState<string[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  useEffect(() => {
    setChosenId(props.recordId || '');
    setRequestKg('');
    setPaymentKg('');
    setSelected([]);
    setReasons({});
  }, [weekStart, props.recordId, today, paymentDate]);
  const current = expenses.filter(e => e.date >= weekStart);
  const earlier = expenses.filter(e => e.date < weekStart);
  const pendingExpenses = state.expenses.filter(e => e.date >= weekStart && e.date <= today &&
    e.date < addDays(weekStart, 7) && !e.approvedAt && e.paid < e.amount);
  const expired = !!selectedRequest && requisitionExpired(selectedRequest, clock) &&
    !selectedRequest.returnedAt && !selectedRequest.cancelledAt;
  const plan = useMemo(() => ({
    paymentDate,
    requestLeafKg: requestKg === '' ? undefined : Number(requestKg),
    paymentLeafKg: paymentKg === '' ? undefined : Number(paymentKg),
  }), [paymentDate, requestKg, paymentKg]);
  const computed = useMemo(() => {
    if (!preparing) return { snapshot: null, issues: [] as string[] };
    try {
      return previewRequisition(state, weekStart, today, selected, reasons, clock, plan);
    } catch (e) {
      return {
        snapshot: null,
        issues: [e instanceof Error ? e.message : 'Check the estimates and selected expenses.'],
      };
    }
  }, [state, weekStart, today, selected, reasons, clock, plan, preparing]);
  const canCancel =
    canCancelPreviousRequisition(state, weekStart, actor, clock) &&
    selectedRequest &&
    !selectedRequest.approvedAt &&
    !selectedRequest.directorSubmittedAt &&
    !selectedRequest.cancelledAt &&
    !selectedRequest.returnedAt;

  async function act(type: string, payload: Record<string, unknown>) {
    if (pending || busy) return false;
    setPending(true);
    try {
      return await dispatch(type, payload);
    } finally {
      setPending(false);
    }
  }
  async function download() {
    if (
      !manager ||
      !selectedRequest?.approvedAt ||
      !selectedRequest.directorSubmittedAt ||
      selectedRequest.cancelledAt ||
      selectedRequest.returnedAt
    )
      return;
    setPending(true);
    try {
      const response = await fetch(
        `/api/requisition?week=${encodeURIComponent(weekStart)}&id=${encodeURIComponent(selectedRequest.id)}`,
        { cache: 'no-store' },
      );
      if (!response.ok) {
        const err = await response.json();
        throw Error(err.error || 'PDF download failed.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `HORTE-Requisition-${weekStart}-${selectedRequest.id.slice(-8)}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'PDF download failed.', 'error');
    } finally {
      setPending(false);
    }
  }
  async function managerReturn() {
    if (!selectedRequest) return;
    const reason = window.prompt(
      'Explain what the clerk must correct. This freezes the original document in the audit trail:',
    );
    if (!reason?.trim()) return;
    await act('requisition.return', { weekStart, id: selectedRequest.id, reason: reason.trim() });
  }
  async function closeDraft() {
    if (!selectedRequest) return;
    const reason = window.prompt('Why should this earlier-week draft be closed?');
    if (!reason?.trim()) return;
    await act('requisition.cancel', { weekStart, id: selectedRequest.id, reason: reason.trim() });
  }

  return (
    <div
      id="payroll-forecast"
      role="tabpanel"
      aria-labelledby="payroll-tab-forecast"
      className="stack requisition-screen"
    >
      <div className="requisition-print-block">
        Official requisitions are issued as manager-approved PDF documents. This screen is a read-only review.
      </div>
      <div className="stack requisition-content">
        <ApprovedPlanCosts state={state} week={weekStart} today={today}/>
        <Panel className="requisition-panel">
          <div className="section-heading">
            <div>
              <div className="eyebrow">PAYROLL &amp; CASH</div>
              <h2>Weekly pay requisition</h2>
              <p className="muted">Review team wages, available payroll cash and approved expenses.</p>
            </div>
            <Badge tone={selectedRequest ? tone(selectedRequest) : canPrepare ? 'green' : 'neutral'}>
              {expired ? 'Expired' : selectedRequest ? status(selectedRequest) : canPrepare ? 'Draft preview' : 'No submitted request'}
            </Badge>
          </div>
          {(manager || clerk) && !week.final && !fundedDate && !selectedRequest?.directorSubmittedAt && (
            <Help>
              {schedule ? schedule.requestDate && schedule.paymentDate
                ? <>Send on <strong>{dayLabel(schedule.requestDate)}</strong> before noon Uganda time for payment on <strong>{dayLabel(schedule.paymentDate)}</strong>.</>
                : schedule.paymentDate ? 'Only one working day is scheduled. There is no earlier working morning this week for a requisition.'
                : 'The estate is closed for the entire week. No payday is scheduled.'
                : 'Prepare and send before noon Uganda time on the day before payment. For a Saturday payday, send on Friday.'}
              {open && <strong> Today’s request is for {dayLabel(paymentDate)}.</strong>}
              {open && minutes < ATTENDANCE_CUTOFF && <p>Casual attendance is still open until 8 am. Review the marks before sending.</p>}
            </Help>
          )}
          {expired && <Help tone="warning">The noon deadline has passed. This request cannot be sent. A new request must use the next intended payment date.</Help>}
          {open && (manager || clerk) && pendingExpenses.length > 0 && (
            <Help tone="warning">
              <strong>Awaiting expense approval · excluded from funding</strong>
              {pendingExpenses.map(e => <div key={e.id}>{prettyDate(e.date)} · {e.supplier} · {e.description} · {money(e.amount - e.paid)}</div>)}
            </Help>
          )}
          {preparing && latest?.returnedAt && (
            <Help tone="warning">
              <strong>Returned for correction</strong> · {latest.returnReason}
            </Help>
          )}
          {(requests.length > 1 || (canPrepare && requests.length > 0)) && (
            <Field label="View requisition">
              <select
                className="input select"
                value={selectedRequest?.id || ''}
                onChange={(event) => setChosenId(event.target.value)}
              >
                {canPrepare && (
                  <option value="">
                    Prepare new requisition
                  </option>
                )}
                {requests.map((r, i) => (
                  <option key={r.id} value={r.id}>
                    #{i + 1} ·{' '}
                    {prettyDate(r.cutoffDate || addDays(weekStart, 4), { day: 'numeric', month: 'short' })} ·{' '}
                    {money(r.total)} · {r.payrollSupplement ? 'Supplementary payroll · ' : r.kind === 'supplementary' ? 'Supplementary · ' : ''}
                    {status(r)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {selectedRequest && (
            <div key={selectedRequest.id} className="stack">
              {selectedRequest.directorSubmittedAt && !selectedRequest.cancelledAt && !selectedRequest.returnedAt && props.onTransfers &&
                <Button variant="secondary" onClick={() => props.onTransfers?.(selectedRequest.id)}>
                  Mobile Money · {money(transferRoom(state, week, selectedRequest).remaining)} still to send
                </Button>}
              {selectedRequest.directorSubmittedAt && !selectedRequest.payrollSupplement && <Help>Expenses are fixed. Record each supplier payment in Expenses. A missed invoice can be included in a later week with an explanation.</Help>}
              <RequisitionSummary report={selectedRequest} />
              <div className="requisition-review-grid">
                <div>
                  <strong>{selectedRequest.payrollSupplement ? 'Prepared from final payroll' : 'Prepared by clerk'}</strong>
                  <p className="muted">
                    {selectedRequest.submittedByName} · {fmt(selectedRequest.submittedAt)}
                  </p>
                </div>
                <div>
                  <strong>Manager approval</strong>
                  <p className="muted">
                    {selectedRequest.approvedAt
                      ? selectedRequest.approvedByName + ' · ' + fmt(selectedRequest.approvedAt)
                      : 'Awaiting approval'}
                  </p>
                </div>
                <div>
                  <strong>Director submission</strong>
                  <p className="muted">
                    {selectedRequest.directorSubmittedAt
                      ? selectedRequest.directorSubmittedByName + ' · ' + fmt(selectedRequest.directorSubmittedAt)
                      : 'Not yet submitted'}
                  </p>
                </div>
              </div>
              {selectedRequest.returnedAt && (
                <Help tone="warning">
                  <strong>Returned for correction:</strong> {selectedRequest.returnReason}. The clerk can prepare a
                  corrected replacement.
                </Help>
              )}
              {selectedRequest.cancelledAt && (
                <Help>
                  <strong>Closed draft:</strong> {selectedRequest.cancellationReason}
                </Help>
              )}
              {manager &&
                !selectedRequest.cancelledAt &&
                !selectedRequest.returnedAt &&
                !selectedRequest.directorSubmittedAt && (
                  <div className="form-actions">
                    {!expired && (!selectedRequest.approvedAt ? (
                      <Button
                        disabled={busy || pending}
                        onClick={() => {
                          if (window.confirm(`Approve ${money(selectedRequest.total)} for director funding?`))
                            void act('requisition.approve', { weekStart, id: selectedRequest.id });
                        }}
                      >
                        <FileCheck2 size={16} /> Approve
                      </Button>
                    ) : (
                      <Button
                        disabled={busy || pending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Submit approved ${money(selectedRequest.total)} to the director? It will become visible in the director's workspace.`,
                            )
                          )
                            void act('requisition.sendDirector', { weekStart, id: selectedRequest.id });
                        }}
                      >
                        <Send size={16} /> Submit to director
                      </Button>
                    ))}
                    <Button variant="secondary" disabled={busy || pending} onClick={() => void managerReturn()}>
                      <RotateCcw size={16} /> Return with reason
                    </Button>
                    {canCancel && (
                      <Button variant="ghost" disabled={busy || pending} onClick={() => void closeDraft()}>
                        <ArchiveX size={16} /> Close old draft
                      </Button>
                    )}
                  </div>
                )}
              {manager &&
                selectedRequest.approvedAt &&
                selectedRequest.directorSubmittedAt &&
                !selectedRequest.returnedAt &&
                !selectedRequest.cancelledAt && (
                  <div className="form-actions">
                    <Button variant="secondary" disabled={busy || pending} onClick={() => void download()}>
                      <Download size={16} /> Download approved PDF
                    </Button>
                  </div>
                )}
            </div>
          )}
        </Panel>

        {preparing && (
          <Panel className="requisition-panel">
            <div className="section-heading">
              <div>
                <h2>Prepare payment request</h2>
                <p className="muted">Request on {dayLabel(today)} · Pay on {dayLabel(paymentDate)}</p>
              </div>
              <ClipboardList size={22} />
            </div>
            <>
              <p>Casual wages use attendance through today and full attendance on payday. Plucking wages use final field reports from earlier working days.</p>
              <div className="form-grid">
                <Field label="Request day green leaf (kg)" hint={dayLabel(today)}>
                  <Input type="number" min="0" step="0.001" inputMode="decimal" placeholder="Estimated kg"
                    value={requestKg} onChange={e => setRequestKg(e.target.value)} disabled={busy || pending} />
                </Field>
                <Field label="Payment day green leaf (kg)" hint={dayLabel(paymentDate)}>
                  <Input type="number" min="0" step="0.001" inputMode="decimal" placeholder="Estimated kg"
                    value={paymentKg} onChange={e => setPaymentKg(e.target.value)} disabled={busy || pending} />
                </Field>
              </div>
              <p className="muted">Enter one total for all pluckers per day. Enter 0 if no leaf is expected.</p>
            </>
            <h3>This week’s expenses · included automatically</h3>
            {current.length === 0 && <p className="muted">No uncovered approved balances this week.</p>}
            {current.map(e => (
              <div className="requisition-expense" key={e.id}>
                <strong>{prettyDate(e.date)} · {e.category} · {money(e.amount - e.paid)}</strong>
                <small>{e.supplier} · {e.description} · {e.reference}</small>
              </div>
            ))}
            {earlier.length > 0 && <>
              <h3>Uncovered earlier expenses · optional</h3>
              {earlier.map(e => (
                <div className="requisition-expense" key={e.id}>
                  <label className="requisition-expense-select">
                    <input type="checkbox" checked={selected.includes(e.id)} disabled={busy || pending}
                      onChange={ev => setSelected(ev.target.checked ? [...selected, e.id] : selected.filter(id => id !== e.id))} />
                    <span>
                      <strong>{prettyDate(e.date)} · {e.category} · {money(e.amount - e.paid)}</strong>
                      <small>{e.supplier} · {e.description} · {e.reference}</small>
                    </span>
                  </label>
                  {selected.includes(e.id) && (
                    <Field label="Why is this expense being requested now?" hint="Required · 12–500 characters">
                      <textarea className="input" maxLength={500} rows={2} required
                        value={reasons[e.id] || ''}
                        onChange={ev => setReasons(old => ({ ...old, [e.id]: ev.target.value }))} />
                    </Field>
                  )}
                </div>
              ))}
            </>}
            {computed.snapshot && <RequisitionSummary report={computed.snapshot} preview />}
            {computed.issues.length > 0 && (
              <Help tone="warning">
                {computed.issues.map((i, j) => (
                  <div key={j}>{i}</div>
                ))}
              </Help>
            )}
            <div className="form-actions">
              <Button
                disabled={busy || pending || computed.issues.length > 0 || !computed.snapshot}
                onClick={() => {
                  if (
                    window.confirm(
                      `Send ${money(computed.snapshot?.total || 0)} to the manager for payment on ${dayLabel(paymentDate)}?`,
                    )
                  )
                    void act('requisition.submit', { weekStart, ...plan, expenseIds: selected, reasons });
                }}
              >
                <Send size={16} /> Send to manager for approval
              </Button>
            </div>
          </Panel>
        )}

        {!preparing && !selectedRequest && (
          <Help>
            {director
              ? 'The manager has not submitted an approved requisition to you for this week.'
              : 'There are no submitted requisitions for this week.'}
          </Help>
        )}
      </div>
    </div>
  );
}
