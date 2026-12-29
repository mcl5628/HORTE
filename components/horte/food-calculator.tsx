'use client';

import { closure } from '@/lib/work-calendar';
import { useEffect, useMemo, useState } from 'react';
import { Calculator, CalendarDays, CheckCheck, CookingPot, Info, LockKeyhole, UsersRound, Wheat, Bean, FlaskConical } from 'lucide-react';
import type { Actor, Dispatch, EstateState, FoodItem } from '@/lib/types';
import { calculateDailyFood } from '@/lib/food-calculator';
import { FOOD_ITEMS, FOOD_LABELS } from '@/lib/food';
import { number, prettyDate } from '@/lib/format';
import { Badge, Button, Field, Help, Input, Panel } from './ui';
import { FoodDailyReportDesk } from './food-daily-report';

const ICONS = { posho: Wheat, beans: Bean, salt: FlaskConical };
const RULES: Record<FoodItem, string> = { posho: '1 kg serves 4 people', beans: '1 kg serves 8 people', salt: '500 g per feeding day' };

export interface FoodCalculatorPreset {
  date: string;
  quantityKg: number;
  peopleServed: number;
  staffPresent: number;
  pluckersPresent: number;
  morningStatus: string;
  reportStatus: string;
}

interface Props {
  state: EstateState;
  today: string;
  canRecord: boolean;
  busy: boolean;
  actor: Actor;
  dispatch: Dispatch;
  notify: (message: string, kind?: 'success' | 'error') => void;
  initialDate?: string;
  onUse: (item: FoodItem, preset: FoodCalculatorPreset) => void;
}

/** Informational until a clerk deliberately prepares a normal food usage draft. */
export function FoodCalculator({ state, today, canRecord, busy, onUse, actor, dispatch, notify, initialDate }: Props) {
  const [date, setDate] = useState(initialDate || today);
  const [historyId, setHistoryId] = useState<string>();
  const [rounding, setRounding] = useState<{key: string; posho: boolean; beans: boolean}>();
  function chooseDate(next: string, id?: string) {
    setDate(next);
    setHistoryId(id);
    setRounding(undefined);
  }
  useEffect(() => { if (initialDate) chooseDate(initialDate); }, [initialDate]);
  const shownDate = date > today ? today : date;
  const reports = (state.foodDailyReports || []).filter(row => row.date === shownDate);
  const active = reports.find(row => row.status !== 'cancelled');
  const current = reports.find(row => row.id === historyId) ?? active;
  const roundingKey = shownDate + (current?.version ?? '');
  const options = useMemo(() => rounding?.key === roundingKey ? rounding : {
    key: roundingKey, posho: current?.roundPosho ?? false, beans: current?.roundBeans ?? false,
  }, [rounding, roundingKey, current?.roundPosho, current?.roundBeans]);
  const estimate = useMemo(() => calculateDailyFood(state, shownDate, options), [state, shownDate, options]);
  const recorded = useMemo(() => FOOD_ITEMS.reduce((result, item) => {
    const usage = (state.foodEntries || []).filter(entry => entry.date === shownDate && entry.item === item && entry.kind === 'usage' && entry.status !== 'cancelled');
    result[item] = {
      approved: usage.filter(entry => entry.status === 'approved').reduce((total, entry) => total + entry.quantityKg, 0),
      pending: usage.filter(entry => entry.status === 'pending' || entry.status === 'returned').length,
      exists: usage.length > 0,
    };
    return result;
  }, {} as Record<FoodItem, { approved: number; pending: number; exists: boolean }>), [state.foodEntries, shownDate]);

  const groupReport = !!active;
  const final = estimate.morningStatus === 'final' || estimate.noPluckingOverride;
  return <section className="food-calculator stack" aria-label="Daily food calculator">
    <Panel className="food-calculator-hero">
      <div className="food-calculator-top">
        <div>
          <div className="eyebrow"><Calculator size={16} /> DAILY MEAL PLANNING</div>
          <h2>Food calculator</h2>
          <p>Plan morning meals using present staff and the submitted pluckers’ morning attendance report. Tea shamba, coffee and Hass casuals are excluded. Weighing and wages remain separate.</p>
        </div>
        <div className="food-calculator-date"><Field label="Feeding date"><Input aria-label="Feeding date" type="date" min="1900-01-01" max={today} value={shownDate} onChange={event => chooseDate(event.target.value || today)} /></Field><small><CalendarDays size={13} /> Uganda calendar date</small></div>
      </div>
      <div className="food-calculator-counts">
        <div><span><UsersRound size={18} /> Staff present</span><strong>{estimate.staffPresent}</strong><small>Marked Present in staff attendance</small></div>
        <div><span><CheckCheck size={18} /> Morning pluckers</span><strong>{estimate.pluckersPresent}</strong><small>Marked present in the morning attendance report</small></div>
        <div className="food-calculator-people"><span><CookingPot size={18} /> People to feed</span><strong>{estimate.totalPeople}</strong><small>{prettyDate(shownDate)}</small></div>
      </div>
      <div className="food-calculator-report-status">
        <Badge tone={final ? 'green' : 'amber'}>{estimate.noPluckingOverride ? 'Final leaf figure · 0 kg' : estimate.morningStatus === 'final' ? 'Morning attendance report · final' : estimate.morningStatus === 'off-duty' ? closure(state, shownDate) : estimate.morningStatus === 'no-pluckers' ? 'No recruited pluckers for date' : 'Morning attendance report pending'}</Badge>
        <span>{estimate.noPluckingOverride ? 'No tea was plucked: only staff marked Present are counted.' : estimate.morningStatus === 'final' ? 'Plucker headcount is taken from the morning attendance report, not kilogram weighings.' : estimate.morningStatus === 'pending' ? 'The food plan is provisional; finalise the morning attendance report before using these quantities.' : 'Only staff marked Present are counted.'}</span>
      </div>
      {estimate.morningStatus === 'pending' && !estimate.noPluckingOverride && <Help tone="warning">The morning plucker report is missing. Open Daily Register → Tea pluckers → Morning attendance, mark workers Present before 10:00 AM EAT and create the morning report. After the deadline only the saved marks can be reported; they cannot be changed.</Help>}
      {estimate.noPluckingOverride && estimate.morningStatus === 'final' && <Help tone="warning">The morning register has recorded check-ins, but the final leaf report is 0 kg. HORTE therefore calculates food for staff only. This does not change food usage already recorded or approved.</Help>}
      {estimate.reportStatus === 'final-plucking' && estimate.morningStatus === 'pending' && <Help tone="warning">The afternoon weighing report exists, but it cannot replace missing morning attendance for food planning.</Help>}
      {estimate.staffNotMarked > 0 && <Help tone="warning">{estimate.staffNotMarked} active {estimate.staffNotMarked === 1 ? 'staff member has' : 'staff members have'} no attendance mark on this date. Only confirmed Present staff are counted; check the staff register if necessary.</Help>}
    </Panel>

    <div className="food-calculator-grid">
      {(['posho', 'beans', 'salt'] as const).map(item => {
        const Icon = ICONS[item];
        const amount = estimate.quantities[item];
        const prior = recorded[item];
        return <div className={`food-calculator-card food-${item}`} key={item}>
          <div className="food-calculator-card-head"><span className="food-calculator-item-icon"><Icon size={22}/></span><span>{FOOD_LABELS[item]}</span></div>
          <strong className="food-calculator-amount">{number(amount, 3)} <small>kg</small></strong>
          {item === 'salt' && <small className="food-calculator-grams">{number(amount * 1000, 0)} grams</small>}
          <p>{RULES[item]}</p>
          {item !== 'salt' && canRecord && (!current || current.status === 'returned') &&
            <label className="food-approval-check"><input type="checkbox" checked={options[item]} disabled={busy}
              onChange={event => setRounding({...options, [item]: event.target.checked})} />
              Round {item} to the nearest whole kg ({number(estimate.totalPeople / (item === 'posho' ? 4 : 8), 3)} kg before rounding)
            </label>}
          {item !== 'salt' && options[item] && <small>Rounded to the nearest kg</small>}
          {item === 'beans' && !options.beans && <small>Only full groups of 8 count</small>}
          <div className="food-calculator-recorded"><span>Already approved for day</span><strong>{number(prior.approved, 3)} kg</strong></div>
          {prior.pending > 0 && <small className="food-calculator-pending">{prior.pending} unapproved usage {prior.pending === 1 ? 'entry' : 'entries'} also recorded</small>}
          {canRecord && <Button variant="secondary" disabled={busy || amount === 0 || prior.exists || groupReport || !estimate.canPrefill} onClick={() => onUse(item, { date: shownDate, quantityKg: amount, peopleServed: estimate.totalPeople, staffPresent: estimate.staffPresent, pluckersPresent: estimate.pluckersPresent, morningStatus: estimate.morningStatus, reportStatus: estimate.reportStatus })}>{groupReport ? 'Use consolidated report' : prior.exists ? 'Usage already recorded' : amount === 0 ? '0 kg calculated' : !estimate.canPrefill ? 'Morning report required' : 'Use in daily usage'}</Button>}
        </div>;
      })}
    </div>
    <FoodDailyReportDesk state={state} actor={actor} dispatch={dispatch} notify={notify} busy={busy} date={shownDate} estimate={estimate} current={current} onChooseDate={chooseDate}/>
    <div className="food-calculator-explainer"><Info size={18}/><span>These are <strong>planning quantities</strong>, not proof of food issued. They do not alter stock. The clerk can submit one consolidated report using the actual issued quantities; manager approval deducts only the foods issued. Individual usage entries remain available for days without a consolidated report. On days with pluckers, submit the morning attendance report before using the estimate. A later final 0 kg leaf report changes the displayed estimate to staff-only but never alters previously recorded food issues.</span><LockKeyhole size={18}/></div>
  </section>;
}
