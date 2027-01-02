'use client';

import { cleanWorkerName, nameCorrectionLocked, recruitmentMatches } from '@/lib/recruitment';
import { useEffect, useState, type FormEvent } from 'react';
import { UserRoundPlus, LockKeyhole, ClipboardList } from 'lucide-react';
import { TEAMS, TEAM_LABELS, type PageProps, type Person, type Team } from '@/lib/types';
import { casualClock, casualFirstWorkDate, casualNumber, isDailyTeam, nextCasualSequence, recruitmentOpen } from '@/lib/casual-register';
import { pluckerNumber, pluckerRecruitmentOpen, pluckerRecruitmentWeek, pluckerFirstWorkDate, pluckerSequence, misplacedPluckers } from '@/lib/plucker-register';
import { hasRole, prettyDate, weekLabel, addDays } from '@/lib/format';
import { crewRequired } from '@/lib/plan-comparisons';
import { weekPlan } from '@/lib/weekly-plans';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, Select, Stat } from './ui';

function confirmMatches(matches: Person[]) {
  const ids = matches.map(p => `${p.workerNo} (${TEAM_LABELS[p.team]})`).join(', ');
  return window.confirm(`This name already appears under ${ids}. Check the register to avoid paying one worker twice. Is this a different person?`);
}

function NameCorrection({ person, state, dispatch, busy, notify, close }:
  Pick<PageProps, 'state' | 'dispatch' | 'busy' | 'notify'> & { person: Person; close: () => void }) {
  const [name, setName] = useState(person.name);
  const [reason, setReason] = useState('');
  const corrected = cleanWorkerName(name);
  const matches = recruitmentMatches(state, person.recruitmentWeek!, [corrected], person.id).matches;
  const current = state.people.find(p => p.id === person.id);
  const stale = !current || current.name !== person.name || current.recruitmentWeek !== person.recruitmentWeek || nameCorrectionLocked(state, current);
  const disabled = busy || stale || !corrected || corrected === person.name || !reason.trim();
  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || (matches.length && !confirmMatches(matches))) return;
    const saved = await dispatch(person.team === 'tea_pluckers' ? 'plucker.rename' : 'casual.rename', {
      personId: person.id, originalName: person.name, name: corrected, reason: reason.trim(), confirmedDistinct: !!matches.length,
    });
    if (saved) { close(); notify(`Spelling corrected for ${person.workerNo}.`); }
  }
  return <Modal open onClose={close} title="Correct worker spelling"
    description={`${person.workerNo} · ${TEAM_LABELS[person.team]} · ${weekLabel(person.recruitmentWeek!)}`}>
    <form className="stack" onSubmit={approve}>
      <p>Current name <strong>{person.name}</strong></p>
      <Field label="Corrected full name"><Input required value={name} maxLength={150} onChange={e=>setName(e.target.value)} /></Field>
      <Field label="Reason for correction"><Input required value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} /></Field>
      {matches.length > 0 && <Help tone="warning">This name also appears under {matches.map(p=>p.workerNo).join(', ')}. Check the worker IDs before approval.</Help>}
      {stale ? <Help tone="warning">This record changed or is now locked. Close this form and review the register.</Help> :
        <Help>Use this only for the same person. The ID, attendance, kilograms and signed reports stay unchanged. The audit log keeps both names and your reason.</Help>}
      <div className="heading-actions">
        <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
        <Button type="submit" disabled={disabled}>Approve correction</Button>
      </div>
    </form>
  </Modal>;
}

export function RecruitmentPage(props: PageProps & { openRegister: (team: Team) => void }) {
  const { state, actor, busy, dispatch, openRegister } = props;
  const [now, setNow] = useState(() => new Date());
  const [name, setName] = useState('');
  const [team, setTeam] = useState<Team | ''>('');
  const [editing, setEditing] = useState<Person>();
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(timer); }, []);
  const clock = casualClock(now), casualWeek = clock.registerWeek;
  const pluckerWeek = pluckerRecruitmentWeek(state, now);
  const weekFor = (t: Team) => t === 'tea_pluckers' ? pluckerWeek : casualWeek;
  const week = team ? weekFor(team) : casualWeek;
  const clerk = hasRole(actor, 'clerk');
  const visible = hasRole(actor, 'clerk', 'manager', 'director');
  const final = !!state.weeks.find(w => w.weekStart === week)?.final;
  const workers = state.people.filter(p => p.kind === 'casual' && p.recruitmentWeek === weekFor(p.team));
  const canRecruit = (t: Team) => t === 'tea_pluckers' ? pluckerRecruitmentOpen(state, weekFor(t), now) : recruitmentOpen(state, weekFor(t), now);
  const nextId = (t: Team) => t === 'tea_pluckers' ? pluckerNumber(pluckerSequence(state, weekFor(t))) : isDailyTeam(t) ? casualNumber(t, nextCasualSequence(state, weekFor(t), t)) : '';
  const open = team !== '' && canRecruit(team);
  const cleaned = cleanWorkerName(name);
  const misplaced = misplacedPluckers(state, now);
  const sameName = cleaned ? recruitmentMatches(state, week, [cleaned], undefined,
    team === 'tea_pluckers' ? misplaced.map(entry=>entry.person) : []).matches : [];
  const policy = team === 'tea_pluckers' ? state.weeklyPluckerStart : state.weeklyCasualStart;
  const manager = hasRole(actor, 'manager');
  const firstDate = team === 'tea_pluckers' ? pluckerFirstWorkDate(state, now) : casualFirstWorkDate(state, week, now);
  const noWork = firstDate > addDays(week, 5);
  const closedReason = !team ? 'Choose one of the four sectors.' : !policy ? 'The weekly register migration is required. Ask the administrator to repair the database.' : noWork ? 'No working day with an open check-in remains this week. Check the work calendar.' : final ? 'This week’s payroll is approved and locked. Ask the manager to review the unpaid payroll; recruitment will not be moved to another week.' : team !== 'tea_pluckers' && week < policy ? `Weekly recruitment begins ${prettyDate(policy)}. Earlier records remain in reports.` : team === 'tea_pluckers' ? 'Refresh the page to obtain the current eligible PLC register.' : 'Recruitment opens Sunday at 6 PM and closes Tuesday at 6 PM, Uganda time.';
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!clerk || busy || !team || !cleaned || cleaned.length > 150) return;
    const current = new Date(), actualWeek = team === 'tea_pluckers' ? pluckerRecruitmentWeek(state, current) : casualClock(current).registerWeek;
    if (actualWeek !== week || !(team === 'tea_pluckers' ? pluckerRecruitmentOpen(state, actualWeek, current) : recruitmentOpen(state, actualWeek, current))) { setNow(current); return props.notify('Recruitment is now closed or the week has changed. Review the current register.', 'error'); }
    const start = team === 'tea_pluckers' ? pluckerFirstWorkDate(state, current) : casualFirstWorkDate(state, actualWeek, current);
    if (firstDate !== start) { setNow(current); return props.notify('The first work day changed. Review it before saving.', 'error'); }
    if (sameName.length && !confirmMatches(sameName)) return;
    const ok = await dispatch(team === 'tea_pluckers' ? 'plucker.recruit' : 'casual.recruit', {
      weekStart: actualWeek, team, names: [cleaned], recruitedOn: start, confirmedDistinct: !!sameName.length,
    });
    if (ok) { setName(''); props.setWeekStart(actualWeek); props.notify(`${cleaned} has been added to ${TEAM_LABELS[team]}.`); }
  }
  async function correctWeek(personId: string, workerName: string) {
    if (!manager || busy) return;
    const reason = window.prompt(`Move ${workerName} into this working week? The current-week PLC ID will be assigned automatically. Enter the reason for correcting the earlier recruitment error.`);
    if (!reason?.trim()) return;
    const matches = recruitmentMatches(state, pluckerWeek, [workerName], personId).matches;
    if (matches.length && !confirmMatches(matches)) return;
    if (await dispatch('plucker.correctWeek', {personId, reason:reason.trim(), confirmedDistinct: !!matches.length})) { props.setWeekStart(pluckerRecruitmentWeek(state, new Date())); props.notify(`${workerName} is now in the current week’s register.`); }
  }
  if (!visible) return <Empty title="Recruitment" description="Only authorised estate staff may access recruitment." />;
  return <div className="stack recruitment-page">
    {manager && editing && <NameCorrection {...props} person={editing} close={()=>setEditing(undefined)} />}
    <PageHeading eyebrow="ESTATE WORKFORCE" title="Recruitment" description="Create a worker once. Their name and weekly ID appear automatically in the correct daily register." />
    <div className="recruitment-week"><div><span className="muted">{team ? `${TEAM_LABELS[team]} recruitment week` : 'Casual recruitment week'}</span><strong>{weekLabel(week)}</strong></div><div className="recruitment-clock"><span className="muted">Uganda time</span><strong>{clock.localTime.slice(0,5)}</strong><Badge tone={final ? 'neutral' : 'green'}>{final ? 'Approved · locked' : 'Weekly register'}</Badge></div></div>
    {TEAMS.some(t=>weekPlan(state,weekFor(t),t)?.approved) && <Help>
      <strong>Approved peak crew by sector</strong>
      <div className="toolbar-group">{TEAMS.map(t=>{
        const plan=weekPlan(state,weekFor(t),t)?.approved;
        if (!plan) return null;
        const count=workers.filter(p=>p.team===t).length, needed=crewRequired(plan.tasks);
        return <Badge key={t} tone={count>needed?'amber':'green'}>{TEAM_LABELS[t]} · {count} recruited / {needed} planned</Badge>;
      })}</div>
    </Help>}
    <div className="stat-grid recruitment-stats">{TEAMS.map(t => <Stat key={t} label={TEAM_LABELS[t]} value={workers.filter(p => p.team === t).length} note={<><span>{canRecruit(t) ? 'Recruitment open' : 'Recruitment closed'}</span> · {nextId(t)} next{weekFor(t)!==casualWeek&&<><br/>{weekLabel(weekFor(t))}</>}</>} />)}</div>
    <Panel className="recruitment-card"><div className="recruitment-card-heading"><div className="recruitment-mark"><UserRoundPlus size={23}/></div><div><h2>Create worker</h2><p className="muted">The worker ID, week and recruitment date are generated automatically.</p></div>{team && <Badge tone={open ? 'green' : 'amber'}>{open ? 'Open' : 'Closed'}</Badge>}</div>
      {clerk ? <form className="stack recruitment-form" onSubmit={create}>
        <div className="recruitment-fields"><Field label="Worker’s full name"><Input required maxLength={150} autoComplete="off" value={name} onChange={e=>setName(e.target.value)} disabled={busy} placeholder="Enter full name" /></Field><Field label="Sector"><Select required value={team} disabled={busy} onChange={e=>setTeam(e.target.value as Team | '')}><option value="">Select sector</option>{TEAMS.map(t=><option key={t} value={t}>{TEAM_LABELS[t]}</option>)}</Select></Field><Button className="recruitment-create" type="submit" disabled={busy || !open || !cleaned}>{busy ? 'Creating…' : 'Create'}</Button></div>
        {team && <div className="recruitment-assignment"><span>Next ID <strong>{nextId(team)}</strong></span><span>First work day <strong>{noWork ? 'None' : prettyDate(firstDate)}</strong></span></div>}
        {team === 'tea_pluckers' && open && <Help>Plucker recruitment has no daily cutoff. {pluckerWeek > clock.today ? `New recruits join the week beginning ${prettyDate(pluckerWeek)}. No wages or attendance are created before that date.` : pluckerFirstWorkDate(state,now)>clock.today ? `The next available working day is ${prettyDate(pluckerFirstWorkDate(state,now))}.` : 'The worker joins the current working week.'}</Help>}
        {team && team !== 'tea_pluckers' && open && firstDate > clock.today &&
          <Help>Check-in closes at 8 am Uganda time. Attendance starts on {prettyDate(firstDate)}. Earlier days will not count as absences.</Help>}
        {!open && <Help tone={team ? 'warning' : ''}>{closedReason}</Help>}
        {sameName.length > 0 && <Help tone="warning">Possible duplicate: {sameName.map(p=>`${p.workerNo} (${TEAM_LABELS[p.team]})`).join(', ')}. Confirm identity before creating another record.</Help>}
        <div className="recruitment-security"><LockKeyhole size={17}/><span>Check the name and sector before creating. Ask the manager to correct a spelling error before payroll approval. Recruitment does not mark attendance or create wages.</span></div>
      </form> : <Help>{manager ? 'The clerk registers workers. You can approve spelling corrections before payroll approval.' : 'The clerk registers workers. You can review the roster below.'}</Help>}
    </Panel>
    {misplaced.length > 0 && <Panel className="recruitment-card"><div className="stack"><h2>Pluckers assigned to a future week by the earlier update</h2><Help tone="warning">These workers were recruited during this working week but assigned a future starting date by the old rule. {manager?'Correct only genuine recruitment mistakes. The original recruitment date and correction history are preserved. No attendance or wages are created.':'Ask the manager to correct their week before recording kilograms. Do not register them again.'}</Help><div className="table-wrap"><table className="data-table recruitment-table"><thead><tr><th>Worker ID</th><th>Name</th><th>Assigned week</th><th>Actual recruitment date</th>{manager&&<th>Correction</th>}</tr></thead><tbody>{misplaced.map(({person:p,firstWork})=><tr key={p.id}><td>{p.workerNo}</td><td>{p.name}</td><td>{prettyDate(p.recruitmentWeek!)}</td><td>{prettyDate(firstWork)}</td>{manager&&<td><Button variant="secondary" type="button" disabled={busy} onClick={()=>void correctWeek(p.id,p.name)}>Move to current week</Button></td>}</tr>)}</tbody></table></div></div></Panel>}
    <Panel className="recruitment-card"><div className="recruitment-card-heading"><div className="recruitment-mark"><ClipboardList size={23}/></div><div><h2>Workers in current recruitment registers</h2><p className="muted">Weekly roster · {workers.length} workers</p></div></div>
      {workers.length ? <div className="table-wrap"><table className="data-table recruitment-table"><thead><tr><th>Worker ID</th><th>Full name</th><th>Sector</th><th>Week beginning</th><th>First work day</th><th className="register-action">Register</th>{manager && <th>Name correction</th>}</tr></thead><tbody>{[...workers].sort((a,b)=>TEAMS.indexOf(a.team)-TEAMS.indexOf(b.team)||(a.recruitmentSequence||0)-(b.recruitmentSequence||0)).map(p=><tr key={p.id}><td className="numeric">{p.workerNo}</td><td><strong>{p.name}</strong></td><td>{TEAM_LABELS[p.team]}</td><td>{p.recruitmentWeek ? prettyDate(p.recruitmentWeek) : '—'}</td><td>{p.recruitedOn ? prettyDate(p.recruitedOn) : '—'}</td><td className="register-action"><Button variant="ghost" type="button" disabled={busy} onClick={()=>{props.setWeekStart(weekFor(p.team));openRegister(p.team)}}>Open register</Button></td>{manager && <td>{nameCorrectionLocked(state,p) ? <Badge>Locked</Badge> : <Button variant="secondary" type="button" disabled={busy} onClick={()=>setEditing(p)}>Correct spelling</Button>}</td>}</tr>)}</tbody></table></div>:<Empty title="No workers recruited yet" description="New workers will appear here and in their sector's daily register as soon as they are saved." />}
      <p className="muted">Each week has its own IDs. Previous weeks are retained in People &amp; attendance and Reports.</p>
    </Panel>
  </div>;
}
