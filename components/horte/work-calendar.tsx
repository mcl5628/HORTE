'use client';
import { useState, type ReactNode } from 'react';
import { CalendarDays, ChevronRight, Clock3, Save, Wallet } from 'lucide-react';
import { calendarLock, getWeek, payrollEndDate } from '@/lib/domain';
import { hasRole, mondayOf, prettyDate, todayKampala, weekDates } from '@/lib/format';
import { workDayLabel } from '@/lib/overview';
import type { CalendarDay, PageProps, PayrollWeek } from '@/lib/types';
import { calendarConflict, calendarSchedule, dayLabels } from '@/lib/work-calendar';
import { Badge, Button, Field, Help, Panel, PageHeading, Select } from './ui';

const choices: CalendarDay[] = ['work', 'holiday', 'closed'];
const weekday = (date: string) => prettyDate(date, { weekday: 'long' });

export function CalendarSummary({ week, open }: { week: PayrollWeek; open: () => void }) {
  const { working, dates, paymentDate, requestDate } = calendarSchedule(week.weekStart, week.calendar);
  const exceptions = dates.filter(date => !working.includes(date)).map(date =>
    weekday(date) + ' · ' + dayLabels[week.calendar!.days[dates.indexOf(date)]]);
  return <button className="calendar-summary" onClick={open}>
    <CalendarDays size={20}/>
    <span><strong>Work calendar</strong>
      {week.calendar && <span> · {working.length} working {working.length === 1 ? 'day' : 'days'}</span>}
      {week.calendar && <small>{!paymentDate ? 'Estate closed all week' :
        [requestDate && 'Send ' + workDayLabel(requestDate) + ' before noon', 'Pay ' + workDayLabel(paymentDate),
          ...exceptions].filter(Boolean).join('  ·  ')}</small>}
    </span>
    <ChevronRight size={17}/>
  </button>;
}

export function WorkCalendarPage({ state, actor, weekStart, setWeekStart, dispatch, busy, picker }: PageProps & { picker: ReactNode }) {
  const week = getWeek(state, weekStart);
  const manager = hasRole(actor, 'manager') && !hasRole(actor, 'director');
  const lock = manager ? calendarLock(state, week) : 'The estate manager sets the working week.';
  const initial = week.calendar?.days ?? weekDates(weekStart).map((date): CalendarDay =>
    date > payrollEndDate(state, week) ? 'closed' : 'work');
  const [draft, setDraft] = useState<CalendarDay[]>();
  const days = draft ?? initial;
  const dirty = days.some((day, i) => day !== initial[i]);
  const { working, dates, paymentDate, requestDate } = calendarSchedule(weekStart, { days });
  const conflict = !lock && calendarConflict(state, weekStart, { days });
  const affected = dirty && !conflict ? state.people.filter(person =>
    person.kind === 'casual' && person.active && person.recruitmentWeek === weekStart && person.recruitedOn &&
    dates.some((date, i) => days[i] !== initial[i] && (
      (date === person.recruitedOn && days[i] !== 'work') ||
      (date < person.recruitedOn! && days[i] === 'work')
    ))) : [];
  const preview = !week.calendar && !lock;
  const today = todayKampala();
  const current = mondayOf(today);
  function choosePayday(value: string) {
    const day = days[dates.indexOf(value)];
    if (day !== 'work' && !window.confirm(
      `${workDayLabel(value)} is marked "${dayLabels[day]}". Reopen it as a working day and make it payday? Later working days will close.`
    )) return;
    setDraft(days.map((day, i) => dates[i] === value ? 'work' : dates[i] > value && day === 'work' ? 'closed' : day));
  }
  async function save() {
    if (await dispatch('calendar.save', { weekStart, days })) setDraft(undefined);
  }
  return <>
    <PageHeading eyebrow="ESTATE" title="Work calendar" description="Plan working days, public holidays and estate closures. All times are Uganda time.">
      {picker}
      {current !== weekStart && <Button variant="secondary" onClick={() => setWeekStart(current)}>This week</Button>}
    </PageHeading>
    <div className="calendar-layout">
      <Panel className="calendar-days">
        <div className="panel-header"><div><h2>Working week</h2><p>Sunday is always off duty.</p></div>
          <Badge tone={dirty ? 'amber' : week.calendar ? 'green' : 'neutral'}>{dirty ? 'Unsaved' : week.calendar ? 'Saved' : 'Default'}</Badge>
        </div>
        {dates.map((date, i) => <div key={date} className="calendar-day" data-kind={days[i]}>
          <span className="calendar-date">{prettyDate(date, { day: '2-digit' })}<small>{prettyDate(date, { month: 'short' })}</small></span>
          <div><strong>{weekday(date)}</strong>
            <small>{[date === today && 'Today', (week.calendar || preview) &&
              (date === paymentDate ? 'Payday' : date === requestDate ? 'Requisition' : '')].filter(Boolean).join(' · ')}</small>
          </div>
          {lock ? <span>{dayLabels[days[i]]}</span> :
            <Select aria-label={weekday(date)} value={days[i]} disabled={busy}
              onChange={e => setDraft(days.map((day, j) => i === j ? e.target.value as CalendarDay : day))}>
              {choices.map(kind => <option value={kind} key={kind}>{dayLabels[kind]}</option>)}
            </Select>}
        </div>)}
      </Panel>
      <Panel className="calendar-plan">
        <h2>{dirty || preview ? 'Schedule preview' : 'Week at a glance'}</h2>
        <div aria-live="polite">
          <div><CalendarDays/><span>Working days<strong>{working.length} of 6 days</strong></span></div>
          <div><Wallet/><span>Intended payday<strong>{paymentDate ? workDayLabel(paymentDate) : 'None'}</strong></span></div>
          <div><Clock3/><span>Requisition deadline<strong>{requestDate ? workDayLabel(requestDate) + ' · before noon' : 'None'}</strong></span></div>
        </div>
        {!lock && <Field label="Choose payday" hint="Payday is the last working day. Choosing an earlier date closes the working days after it.">
          <Select value={paymentDate ?? ''} onChange={e => choosePayday(e.target.value)} disabled={busy}>
            {!paymentDate && <option value="" disabled>No payday</option>}
            {dates.map(date => <option key={date} value={date}>{workDayLabel(date)}</option>)}
          </Select>
        </Field>}
        {conflict ? <Help tone="warning">{conflict}</Help> :
          !paymentDate ? <Help>No attendance, requisition or payroll is expected for a fully closed week.</Help> :
          !requestDate ? <Help tone="warning">A one-day week has no earlier working morning for a requisition. Actual payroll is still available.</Help> :
          !week.calendar && !dirty ? <Help>Until a calendar is saved, the clerk can request payment for the following day on any weekday morning.</Help> :
          <Help>The clerk prepares the request on the previous working morning. The manager reviews it and sends it to the director before noon.</Help>}
        {affected.length > 0 && <Help tone="warning">
          Check recruitment dates for {affected.slice(0,4).map(p=>p.workerNo).join(', ')}
          {affected.length > 4 ? ` and ${affected.length - 4} more` : ''}. Saving keeps their original start dates.
          Attendance can only begin on an open day on or after each worker’s start.
        </Help>}
        {lock ? <p className="muted">{lock}</p> : <div className="heading-actions">
          <Button disabled={busy || !!conflict || (!!week.calendar && !dirty)} onClick={save}><Save/>{busy ? 'Saving…' : 'Save calendar'}</Button>
          {dirty && <Button variant="ghost" disabled={busy} onClick={() => setDraft(undefined)}>Discard changes</Button>}
        </div>}
      </Panel>
    </div>
  </>;
}
