'use client';

import { staffRoles, staffRoleLabel, staffRoleValue } from '@/lib/staff';
import { closure } from '@/lib/work-calendar';
import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Download, ExternalLink, Eye, FileText, Leaf, Pencil, Plus, ReceiptText, Scale, Trash2, Truck, UserRound, UsersRound } from 'lucide-react';
import { AttendanceStatus, Delivery, EstateState, FactoryReceipt, PageProps, Person, ReceiptCoverage, Team, TEAMS, TEAM_LABELS, Weighing } from '@/lib/types';
import { addDays, exportCSV, hasRole, mondayOf, number, prettyDate, todayKampala, weekDates, weekLabel } from '@/lib/format';
import { deliveryFieldKg, getTeaSummary, receiptFactoryShares, unallocatedFieldKg } from '@/lib/domain';
import { deliveryCsv, loadComparison, periodReceiptRows, receiptCsv } from '@/lib/tea-deliveries';
import { inWorkWeek } from '@/lib/work-weeks';
import { WeeklyCasualRegister } from './weekly-casual-register';
import { WeeklyPluckerRegister } from './weekly-plucker-register';
import { MorningPluckerRegister } from './morning-plucker-register';
import { attachmentUrl, uploadFile } from '@/lib/client';
import { Badge, Button, Empty, Field, Help, Input, Modal, PageHeading, Panel, SearchInput, Select, Stat, Submit } from './ui';

const statusLabels: Record<AttendanceStatus, string> = { present: 'Present', no_work: 'No work', absent: 'Absent', leave: 'On leave', off: 'Off', official: 'Official duty' };
const kg = (value: number) => number(value, 3);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const recordToday = (props: PageProps) => props.actor.today || todayKampala();
const cleanDate = (date: string, today: string) => date && date <= today ? date : today;
const isSunday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
const canRecord = (props: PageProps) => hasRole(props.actor, 'clerk') && !hasRole(props.actor, 'director');
const teamVisible = (props: PageProps, team: Team) => hasRole(props.actor, 'director', 'manager', 'clerk') || props.actor.team === team;
const personMatches = (person: Person, query: string) => `${person.workerNo} ${person.name} ${person.kind === 'staff' ? staffRoleLabel(person.staffRole) : ''}`.toLowerCase().includes(query.trim().toLowerCase());
function TeamOptions({ props, all = true }: { props: PageProps; all?: boolean }) { return <>{all && <option value="all">All teams</option>}{TEAMS.filter(team => teamVisible(props, team)).map(team => <option key={team} value={team}>{TEAM_LABELS[team]}</option>)}</>; }
function ReadOnlyNote({ children }: { children?: ReactNode }) { return <Help>{children || 'You can review these records. The clerk records daily work and factory documents.'}</Help>; }
function WeekPicker({ props }: { props: PageProps }) {
  const today = recordToday(props);
  return <div className="toolbar" style={{ gap: 8 }}><Button variant="secondary" aria-label="Previous week" onClick={() => props.setWeekStart(addDays(props.weekStart, -7))}><ChevronLeft size={18} /></Button><Field label="Week beginning"><Input aria-label="Week beginning" type="date" value={props.weekStart} max={today} onChange={e => { if (e.target.value) props.setWeekStart(mondayOf(e.target.value)); }} /></Field><Button variant="secondary" aria-label="Next week" disabled={addDays(props.weekStart, 7) > mondayOf(today)} onClick={() => props.setWeekStart(addDays(props.weekStart, 7))}><ChevronRight size={18} /></Button></div>;
}

export function StaffRecordsPanel(props: PageProps) {
  const [search, setSearch] = useState('');
  const [team, setTeam] = useState('all');
  const [active, setActive] = useState('active');
  const [editor, setEditor] = useState<Person | 'new' | 'manager' | 'clerk' | null>(null);
  const [detail, setDetail] = useState<Person | null>(null);
  const permitted = hasRole(props.actor, 'director');
  const accessible = props.state.people.filter(person => person.kind === 'staff' && teamVisible(props, person.team));
  const people = accessible.filter(person => personMatches(person, search) && (team === 'all' || person.team === team)
    && (active === 'all' || person.active === (active === 'active')))
    .sort((a, b) => a.workerNo.localeCompare(b.workerNo, undefined, { numeric: true }));
  const editing = editor && typeof editor === 'object' ? editor : undefined;
  const initialRole = editor === 'manager' || editor === 'clerk' ? editor : '';
  function saved(isActive: boolean) {
    setSearch('');
    setTeam('all');
    setActive(isActive ? 'active' : 'inactive');
    setEditor(null);
  }
  function download() {
    exportCSV('HORTE-staff.csv', [['Worker ID', 'Name', 'Type', 'Team', 'Staff role', 'Phone', 'Status', 'Notes', 'Recruitment week'],
      ...people.map(p => [p.workerNo, p.name, p.kind, TEAM_LABELS[p.team], staffRoleLabel(p.staffRole), p.phone, p.active ? 'Active' : 'Inactive', p.notes, p.recruitmentWeek])]);
  }
  return <div className="stack">
    <div className="panel-header" style={{padding:0,flexWrap:'wrap'}}>
      <div><h2>Staff records</h2><p>{accessible.filter(p => p.active).length} active staff · The director manages staff records. The clerk marks attendance.</p></div>
      <div className="heading-actions">
        {permitted && <>
          <Button variant="secondary" onClick={() => setEditor('manager')}><Plus/>Add manager</Button>
          <Button variant="secondary" onClick={() => setEditor('clerk')}><Plus/>Add clerk</Button>
          <Button onClick={() => setEditor('new')}><Plus/>Add staff member</Button>
        </>}
        <Button variant="ghost" onClick={download} disabled={!people.length}><Download/>Export staff</Button>
      </div>
    </div>
    <Panel>
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, staff ID or role"/>
        <Select aria-label="Filter team" value={team} onChange={e => setTeam(e.target.value)}><TeamOptions props={props}/></Select>
        <Select aria-label="Filter active status" value={active} onChange={e => setActive(e.target.value)}>
          <option value="active">Active staff</option><option value="inactive">Inactive staff</option><option value="all">All staff</option>
        </Select>
      </div>
      {people.length ? <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Worker ID</th><th>Name</th><th>Staff role</th><th>Team</th><th>Phone</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{people.map(person => {
          const canEdit = permitted && !person.recruitmentWeek;
          return <tr key={person.id}>
            <td>{person.workerNo}</td><td><strong>{person.name}</strong></td>
            <td><Badge tone="blue">{staffRoleLabel(person.staffRole)}</Badge></td>
            <td>{TEAM_LABELS[person.team]}</td><td>{person.phone || '—'}</td>
            <td><Badge tone={person.active ? 'green' : 'neutral'}>{person.active ? 'Active' : 'Inactive'}</Badge></td>
            <td><Button variant="ghost" aria-label={`${canEdit ? 'Edit' : 'View'} ${person.name}`}
              onClick={() => canEdit ? setEditor(person) : setDetail(person)}>{canEdit ? <><Pencil/>Edit</> : <><Eye/>View</>}</Button></td>
          </tr>;
        })}</tbody>
      </table></div> : <Empty title={accessible.length ? 'No matching staff' : 'No estate staff registered'}
        description={accessible.length ? 'Try another name, worker ID, role, team or status.' : 'The director can add a manager, clerk or another staff member here.'}/>}
    </Panel>
    {permitted && <Modal open={editor !== null} onClose={() => { if (!props.busy) setEditor(null); }}
      title={editing ? 'Edit staff member' : initialRole ? 'Add ' + initialRole : 'Add staff member'}
      description="Use a unique estate worker number. Manage sign-in permissions separately in Estate settings." wide>
      {editor && <PersonForm key={editing?.id ?? initialRole} props={props} person={editing} initialRole={initialRole}
        onSaved={saved} onCancel={() => setEditor(null)}/>}
    </Modal>}
    <Modal open={detail !== null} onClose={() => setDetail(null)} title={detail?.name || 'Person details'}>
      {detail && <div className="stack"><div><Badge tone="green">{detail.workerNo}</Badge> <Badge>{staffRoleLabel(detail.staffRole)}</Badge></div>
        <p>{TEAM_LABELS[detail.team]}</p><p>{detail.phone || 'No phone recorded'}</p><p>{detail.notes || 'No additional notes'}</p>
        <Button variant="secondary" onClick={() => setDetail(null)}>Close details</Button></div>}
    </Modal>
  </div>;
}

function PersonForm({ props, person, initialRole, onSaved, onCancel }: {
  props: PageProps; person?: Person; initialRole: string; onSaved: (active: boolean) => void; onCancel: () => void;
}) {
  const title = staffRoleValue(person?.staffRole ?? initialRole);
  const custom = !!title && !Object.hasOwn(staffRoles, title);
  const [role, setRole] = useState(custom ? 'other' : title);
  const [active, setActive] = useState(person?.active ?? true);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (key: string) => String(data.get(key) ?? '').trim();
    const staffRole = role === 'other' ? field('other') : role;
    if (await props.dispatch('person.save', {
      ...(person && { id: person.id }), kind: 'staff', name: field('name'), workerNo: field('workerNo'),
      staffRole, team: field('team'), phone: field('phone'), notes: field('notes'), active,
    })) onSaved(active);
  }
  return <form className="stack" onSubmit={save}>
    <div className="form-grid">
      <Field label="Worker number / ID *" hint="Letters and leading zeros are preserved.">
        <Input required name="workerNo" defaultValue={person?.workerNo} placeholder="e.g. STF-001" autoComplete="off"/>
      </Field>
      <Field label="Full name *"><Input required name="name" defaultValue={person?.name} placeholder="Worker’s full name" autoComplete="name"/></Field>
      <Field label="Staff role *">
        <Select required name="staffRole" value={role} onChange={e => setRole(e.target.value)}>
          <option value="">Choose a staff role</option>
          {Object.entries(staffRoles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          <option value="other">Other estate staff</option>
        </Select>
      </Field>
      {role === 'other' && <Field label="Other staff role *"><Input required name="other" defaultValue={custom ? title : ''} placeholder="e.g. Driver or caretaker"/></Field>}
      <Field label="Primary team *"><Select required name="team" defaultValue={person?.team ?? 'tea_pluckers'}>
        {TEAMS.map(t => <option key={t} value={t}>{TEAM_LABELS[t]}</option>)}
      </Select></Field>
      <Field label="Phone number"><Input type="tel" name="phone" defaultValue={person?.phone} placeholder="Optional contact number" autoComplete="tel"/></Field>
    </div>
    <Field label="Notes"><textarea name="notes" className="input" rows={3} defaultValue={person?.notes} placeholder="Any useful employment or contact notes"/></Field>
    <label style={{ display:'flex', alignItems:'center', gap:10, minHeight:44 }}>
      <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)}/>Active on the estate
    </label>
    <Help>{!active ? 'This person will leave active staff. Their attendance and payment history will be kept.' :
      role === 'manager' ? 'This manager will appear in staff attendance and in the manager choices for cash and worker payments.' :
      'Active staff appear in staff attendance. Staff attendance is separate from casual wages.'}</Help>
    <div className="form-actions">
      <Button type="button" variant="secondary" disabled={props.busy} onClick={onCancel}>Cancel</Button>
      <Submit busy={props.busy}>{person ? 'Save changes' : active ? 'Add to active staff' : 'Save inactive staff member'}</Submit>
    </div>
  </form>;
}

type RegisterValue = { actualTeam?: Team; value: number | null; label: string; status: string; source: string; rounds: number };
function registerValue(state: EstateState, person: Person, date: string, team: Team): RegisterValue {
  const closed = closure(state, date);
  if (closed) return { value: 0, label: closed, status: 'closed', source: '', rounds: 0 };
  const attendance = state.attendance.find(a => a.personId === person.id && a.date === date);
  const rounds = state.weighings.filter(w => w.workerId === person.id && w.date === date);
  if (person.kind === 'staff' && !person.active && !attendance) {
    return { value: null, label: 'No entry', status: 'inactive', source: '', rounds: 0 };
  }
  if (person.kind === 'staff') return { actualTeam: attendance?.team, value: attendance?.status === 'present' || attendance?.status === 'official' ? 1 : attendance ? 0 : null, label: attendance ? statusLabels[attendance.status] : 'Not entered', status: attendance?.status || 'pending', source: attendance?.source || '', rounds: 0 };
  if (attendance && attendance.team !== team) return { value: 0, label: 'Other team', status: 'other_team', source: attendance.source, rounds: 0 };
  if (team === 'tea_pluckers' && rounds.length) return { value: sum(rounds.map(w => w.kg)), label: '', status: 'recorded', source: attendance?.source || rounds[0].source, rounds: rounds.length };
  if (attendance?.status === 'present') return { value: team === 'tea_pluckers' ? null : 1, label: team === 'tea_pluckers' ? 'Kg pending' : '1', status: team === 'tea_pluckers' ? 'pending_kg' : 'present', source: attendance.source, rounds: 0 };
  if (attendance) return { value: 0, label: statusLabels[attendance.status], status: attendance.status, source: attendance.source, rounds: 0 };
  return { value: null, label: 'Not entered', status: 'pending', source: '', rounds: 0 };
}

function PluckerRegisterWorkspace(props: PageProps) {
  // Attention links to historical leaf-report drafts keep the weighing tab.
  const [tab, setTab] = useState<'morning' | 'weighing'>(props.recordId?.startsWith('morning:') ? 'morning' : props.initialRecordWeek || props.recordId ? 'weighing' : 'morning');
  return <div className="stack"><div className="tabs" role="tablist" aria-label="Tea pluckers records">
    <button type="button" role="tab" className={`tab ${tab === 'morning' ? 'active' : ''}`} aria-selected={tab === 'morning'} onClick={() => setTab('morning')}>Morning attendance · 10 AM</button>
    <button type="button" role="tab" className={`tab ${tab === 'weighing' ? 'active' : ''}`} aria-selected={tab === 'weighing'} onClick={() => setTab('weighing')}>Daily kg weighing</button>
  </div>{tab === 'morning' ? <MorningPluckerRegister {...props}/> : <WeeklyPluckerRegister {...props}/>}</div>;
}

export function RegisterPage(props: PageProps & { initialTeam?: Team | 'staff' }) {
  const supervisorOnly = props.actor.roles.length > 0 && props.actor.roles.every(r => r === 'supervisor');
  const sectors = TEAMS.filter(t => !supervisorOnly || t === props.actor.team);
  const [section, setSection] = useState<Team | 'staff'>(props.initialTeam === 'staff' && !supervisorOnly ? 'staff' : sectors.find(t=>t===props.initialTeam) || sectors[0] || 'staff');
  const staff = props.state.people.filter(p => p.kind === 'staff');
  const items: {id:Team|'staff',label:string}[] = sectors.map(t=>({id:t,label:TEAM_LABELS[t]}));
  if (!supervisorOnly) items.push({id:'staff',label:'Staff attendance'});
  const selected = items.find(i=>i.id===section)?.id || items[0]?.id;
  if (!selected) return <Empty title="Daily register" description="Your account is not assigned to a sector."/>;
  return <div className="stack"><div className="tabs" role="tablist" aria-label="Register section">{items.map(i=><button type="button" key={i.id} className={`tab ${selected===i.id?'active':''}`} role="tab" aria-selected={selected===i.id} onClick={()=>setSection(i.id)}>{i.label}</button>)}</div>
    {selected==='tea_pluckers'?<PluckerRegisterWorkspace {...props}/>:selected==='staff'?<BookRegisterPage key="staff" {...props} state={{...props.state,people:staff}} initialTeam="all" staffOnly/>:<WeeklyCasualRegister key={selected} {...props} initialTeam={selected} hideTeamTabs/>}
  </div>;
}

function StaffMark({props, person, date, onDetails}: {
  props: PageProps; person: Person; date: string; onDetails: () => void;
}) {
  const existing = props.state.attendance.find(a => a.personId === person.id && a.date === date);
  function mark(status: 'present' | 'absent') {
    if (props.busy || existing?.status === status) return;
    void props.dispatch('attendance.save', {
      ...(existing && {id:existing.id}), personId:person.id, date, status,
      team:existing?.team ?? person.team, source:existing?.source || 'HORTE staff register', notes:existing?.notes ?? '',
    });
  }
  return <div className="staff-mark" role="group" aria-label={person.name + ' attendance on ' + prettyDate(date)}>
    {(['present','absent'] as const).map(status => <button key={status} type="button"
      className={'staff-mark-' + status} aria-pressed={existing?.status === status}
      aria-label={'Mark ' + person.name + ' ' + status} disabled={props.busy || existing?.status === status}
      onClick={() => mark(status)}>{existing?.status === status && <CheckCircle2 size={15}/>}{statusLabels[status]}</button>)}
    <button type="button" className="staff-mark-details" disabled={props.busy} onClick={onDetails}
      aria-label={'Attendance details for ' + person.name}>Details</button>
  </div>;
}

function BookRegisterPage(props: PageProps & {initialTeam?: Team | 'all'; onlyBook?: boolean; legacy?: boolean; staffOnly?: boolean}) {
  const [tab, setTab] = useState<'casual' | 'staff'>(props.staffOnly?'staff':'casual');
  const [team, setTeam] = useState<Team | 'all'>(props.initialTeam || props.actor.team || 'tea_pluckers');
  const [view, setView] = useState<'week' | 'day'>(props.staffOnly ? 'day' : 'week');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ personId: string; date: string; team: Team } | null>(null);
  const [today, setToday] = useState(todayKampala);
  useEffect(() => {
    const update = () => setToday(todayKampala());
    const midnight = Date.parse(addDays(today,1) + 'T00:00:00+03:00');
    const timer = window.setTimeout(update, Math.max(0, midnight-Date.now()));
    window.addEventListener('focus',update);
    document.addEventListener('visibilitychange',update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus',update);
      document.removeEventListener('visibilitychange',update);
    };
  },[today]);
  const dates = weekDates(props.weekStart);
  const selectedDate = dates.includes(props.selectedDate) ? props.selectedDate : props.weekStart;
  const writable = canRecord(props);
  useEffect(() => { if (window.matchMedia('(max-width: 760px)').matches) setView('day'); }, []);
  const rows = useMemo(() => {
    return props.state.people.filter(person => person.kind === tab && personMatches(person, search)).flatMap(person => {
      const attendance = props.state.attendance.filter(a => a.personId === person.id && dates.includes(a.date));
      const hasWeights = props.state.weighings.some(w => w.workerId === person.id && dates.includes(w.date));
      if (!person.active && !attendance.length && !hasWeights) return [];
      if (tab === 'staff' && view === 'day' && !person.active && !attendance.some(a => a.date === selectedDate)) return [];
      const teams = new Set<Team>([person.team]);
      if (tab === 'casual') { attendance.forEach(a => teams.add(a.team)); if (hasWeights) teams.add('tea_pluckers'); }
      const dailyTeam = tab === 'staff' && view === 'day' ? attendance.find(a => a.date === selectedDate)?.team : undefined;
      return [...teams].filter(t => teamVisible(props, t) && (team === 'all' || (dailyTeam ?? t) === team)).map(t => ({ person, team: t, daily: dates.map(date => registerValue(props.state, person, date, t)) }));
    }).sort((a, b) => a.person.workerNo.localeCompare(b.person.workerNo, undefined, { numeric: true }) || a.team.localeCompare(b.team));
  }, [props.state, props.weekStart, tab, team, search, props.actor, view, selectedDate]);
  const recorded = rows.reduce((total, row) => total + row.daily.filter((d, index) => dates[index] <= today && d.status !== 'closed' && d.value !== null).length, 0);
  const needsEntry = (day: RegisterValue, index: number) => day.status !== 'inactive' && day.value === null && dates[index] <= today;
  const pending = rows.reduce((total, row) => total + row.daily.filter((day,i) => needsEntry(day,i) && (tab !== 'staff' || dates[i] === today)).length, 0);
  const canTap = (day: RegisterValue, date: string) => writable && tab === 'staff' && date === today &&
    day.status !== 'inactive' && day.status !== 'closed';
  const observedKg = sum(rows.filter(row => row.team === 'tea_pluckers' && tab === 'casual').flatMap(row => row.daily.map(d => d.value || 0)));
  const editingPerson = editing ? props.state.people.find(p => p.id === editing.personId) : undefined;
  function download() { exportCSV(`HORTE-${tab}-register-${props.weekStart}.csv`, [['Worker ID', 'Name', tab === 'staff' ? 'Home sector' : 'Team', 'Unit', ...dates, 'Total', tab === 'staff' ? 'Unmarked days' : 'Pending days', ...(tab === 'staff' ? dates.map(date => `Actual sector ${date}`) : [])], ...rows.map(row => [row.person.workerNo, row.person.name, TEAM_LABELS[row.team], tab === 'staff' ? 'attendance' : row.team === 'tea_pluckers' ? 'kg' : 'day', ...row.daily.map(d => d.status === 'closed' || tab === 'staff' ? d.label : d.value === null ? 'Not entered' : d.value), sum(row.daily.map(d => d.value || 0)), row.daily.filter(needsEntry).length, ...(tab === 'staff' ? row.daily.map(day => day.actualTeam ? TEAM_LABELS[day.actualTeam] : '') : [])])]); }
  function openDay(person: Person, date: string, recordTeam: Team) { if (!closure(props.state, date) && date <= today) setEditing({ personId: person.id, date, team: recordTeam }); }
  return <div className="stack"><PageHeading eyebrow="From the supervisor’s book" title="Daily register" description="Record each person once. Daily entries build the same Monday–Saturday weekly sheet."><Button variant="secondary" disabled={!rows.length} onClick={download}><Download size={17} /> Export register</Button></PageHeading>
    <div className="tabs" role="tablist" aria-label="Register type">{!props.staffOnly&&<button type="button" role="tab" aria-selected={tab === 'casual'} className={`tab ${tab === 'casual' ? 'active' : ''}`} onClick={() => {setTab('casual');if(props.onlyBook)setTeam('tea_pluckers');}}>{props.onlyBook?'Tea pluckers':'Casual work'}</button>}{!props.legacy && <button type="button" role="tab" aria-selected={tab === 'staff'} className={`tab ${tab === 'staff' ? 'active' : ''}`} onClick={() => { setTab('staff'); setTeam('all'); }}>Staff attendance</button>}</div>
    <div className="stat-grid"><Stat label={tab === 'staff' ? 'Staff in view' : 'Workers in view'} value={new Set(rows.map(r => r.person.id)).size} note={weekLabel(props.weekStart)} icon={<UsersRound size={21} />} /><Stat label="Days entered" value={recorded} note="Confirmed entries through today" icon={<CheckCircle2 size={21} />} /><Stat label={tab === 'staff' ? 'Unmarked today' : 'Awaiting entry'} value={pending} note={tab === 'staff' && !dates.includes(today) ? 'Outside the current week' : 'Blank entries are not counted as zero'} icon={<CalendarDays size={21} />} />{tab === 'casual' && <Stat label="Leaf recorded" value={`${kg(observedKg)} kg`} note="Field kilograms in this view" icon={<Leaf size={21} />} />}</div>
    {!writable && <ReadOnlyNote>Staff attendance is recorded by the clerk. Other users can review these records but cannot change them.</ReadOnlyNote>}
    {tab === 'staff' && writable && <Help>{view === 'day' && selectedDate !== today
      ? 'This date is locked. You can review earlier attendance in Details.'
      : closure(props.state,today) || 'Tap Present or Absent to save immediately. You can change today’s marks until midnight Uganda time. Use Details to change the work sector, book reference or notes.'}</Help>}
    <Panel><div className="toolbar" style={{ justifyContent: 'space-between' }}><WeekPicker props={props} /><div className="tabs" role="tablist" aria-label="Register layout"><button className={`tab ${view === 'week' ? 'active' : ''}`} type="button" role="tab" aria-selected={view === 'week'} onClick={() => setView('week')}>Weekly grid</button><button className={`tab ${view === 'day' ? 'active' : ''}`} type="button" role="tab" aria-selected={view === 'day'} onClick={() => setView('day')}>Day view</button></div></div><div className="toolbar"><SearchInput value={search} onChange={setSearch} /><Select aria-label={tab === 'staff' ? (view === 'day' ? 'Daily work sector' : 'Home sector') : 'Register team'} value={team} onChange={e => setTeam(e.target.value as Team | 'all')}>{props.onlyBook && tab==='casual'?<option value="tea_pluckers">Tea pluckers</option>:<TeamOptions props={props} />}</Select>{view === 'day' && <Field label="Work date"><Select value={selectedDate} onChange={e => props.setSelectedDate(e.target.value)}>{dates.map(date => <option key={date} value={date} disabled={date > today}>{prettyDate(date, { weekday: 'long', day: 'numeric', month: 'short' })}</option>)}</Select></Field>}</div>
      {!rows.length ? <Empty title="No workers in this register" description="Add people to the estate, or change the team and search filters. Historical records remain available for inactive workers." /> : view === 'week' ? <div className="table-wrap"><table className="data-table" style={{ minWidth: 1040 }}><thead><tr><th style={{ position: 'sticky', left: 0, zIndex: 2, background: 'var(--card, white)', minWidth: 200 }}>Worker</th>{dates.map(date => <th key={date} className="numeric"><span>{prettyDate(date, { weekday: 'short' })}</span><div className="muted" style={{ fontSize: 14 }}>{prettyDate(date, { day: 'numeric', month: 'short' })}</div></th>)}<th className="numeric">{tab === 'staff' ? 'Present / duty' : 'Total'}</th></tr></thead><tbody>{rows.map(row => <tr key={`${row.person.id}-${row.team}`}><td style={{ position: 'sticky', left: 0, zIndex: 1, background: 'var(--card, white)' }}><strong>{row.person.name}</strong><div className="muted" style={{ fontSize: 14 }}>{row.person.workerNo} · {row.person.kind === 'staff' && staffRoleLabel(row.person.staffRole) + ' · Home sector '}{TEAM_LABELS[row.team]}</div>{!row.person.active && <Badge>Inactive</Badge>}</td>{row.daily.map((day, index) => <td key={dates[index]} className="numeric">
        {canTap(day,dates[index]) ? <StaffMark props={props} person={row.person} date={dates[index]} onDetails={() => openDay(row.person,dates[index],row.team)}/> :
        <button type="button" className={`register-cell ${day.status === 'inactive' ? 'inactive' : day.value === null ? 'pending' : 'recorded'}`} style={{ width: '100%', minHeight: 52, borderRadius: 9, padding: '8px 7px', border: '1px solid var(--border)', background: dates[index] > today ? 'transparent' : day.value === null ? 'var(--background)' : 'rgba(32, 107, 76, 0.05)', textAlign: 'center' }} disabled={day.status === 'closed' || day.status === 'inactive' || dates[index] > today} aria-label={`${writable && (tab !== 'staff' || dates[index] === today) ? 'Edit' : 'View'} ${row.person.name}, ${prettyDate(dates[index])}`} onClick={() => openDay(row.person, dates[index], row.team)}>{day.status === 'closed' || day.status === 'inactive' ? <span>{day.label}</span> : dates[index] > today ? <span className="muted">Upcoming</span> : tab === 'staff' ? <span style={{ fontSize: 14 }}>{day.label}{day.actualTeam && <small className="muted" style={{display:'block'}}>{TEAM_LABELS[day.actualTeam]}</small>}</span> : <><span>{day.value === null ? '—' : kg(day.value)}</span>{(day.value === null || day.value === 0 || day.rounds > 1) && <small className="muted" style={{ display: 'block', fontSize: 14 }}>{day.rounds > 1 ? `${day.rounds} rounds` : day.label || 'Recorded zero'}</small>}</>}</button>}
      </td>)}<td className="numeric"><strong>{kg(sum(row.daily.map(d => d.value || 0)))}</strong>{tab === 'casual' && <span className="muted"> {row.team === 'tea_pluckers' ? 'kg' : 'days'}</span>}{row.daily.some(needsEntry) && <div style={{ marginTop: 5 }}><Badge tone="amber">{tab === 'staff' ? 'Unmarked days' : 'Incomplete'}</Badge></div>}</td></tr>)}</tbody></table></div> : <div className="worker-day-list" style={{ display: 'grid', gap: 12 }}>{rows.map(row => { const day = row.daily[dates.indexOf(selectedDate)]; return <div key={`${row.person.id}-${row.team}`} className="record-item" style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><div><strong>{row.person.name}</strong><div className="muted" style={{ fontSize: 14 }}>{row.person.workerNo} · {row.person.kind === 'staff' && staffRoleLabel(row.person.staffRole) + ' · Home sector '}{TEAM_LABELS[row.team]}</div></div><div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}><div className="numeric">{tab === 'staff' ? <><Badge tone={day.value === null ? 'amber' : day.status === 'present' ? 'green' : 'neutral'}>{day.label}</Badge>{day.actualTeam && <small className="muted" style={{display:'block'}}>{TEAM_LABELS[day.actualTeam]}</small>}</> : <><strong>{day.value === null ? day.label : `${kg(day.value)} ${row.team === 'tea_pluckers' ? 'kg' : 'day'}`}</strong>{day.value === 0 && <div className="muted" style={{ fontSize: 14 }}>{day.label || 'Recorded zero'}</div>}</>}</div>{canTap(day,selectedDate) ? <StaffMark props={props} person={row.person} date={selectedDate} onDetails={() => openDay(row.person,selectedDate,row.team)}/> :
        <Button variant="secondary" disabled={!!closure(props.state, selectedDate) || selectedDate > today} onClick={() => openDay(row.person, selectedDate, row.team)}>{tab === 'staff' || !writable ? <><Eye size={16}/>Details</> : <><Pencil size={16}/>Enter work</>}</Button>}</div></div>; })}</div>}
      <Help>{tab === 'staff' ? 'The weekly grid filters staff by home sector. Day view uses the recorded work sector, or the home sector until attendance is marked. Blank days remain unmarked. Staff attendance does not create casual wages.' : '— means not entered. A confirmed zero means no payable work or an explicit zero-kilogram weighing. Sunday is off. Saturday forecasts are kept in Payroll, separate from these actual entries.'}</Help>
    </Panel>
    <Modal open={!!editingPerson && !!editing} onClose={() => { if (!props.busy) setEditing(null); }} title={editingPerson?.name || 'Daily record'} description={editing ? `${editingPerson?.workerNo || ''} · ${prettyDate(editing.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}` : undefined} wide>{editing && editingPerson && <DayEditor key={`${editing.personId}-${editing.date}`} props={props} person={editingPerson} date={editing.date} today={today} preferredTeam={editing.team} onDone={() => setEditing(null)} />}</Modal>
  </div>;
}

function DayEditor({ props, person, date, today, preferredTeam, onDone }: { props: PageProps; person: Person; date: string; today: string; preferredTeam: Team; onDone: () => void }) {
  const existing = props.state.attendance.find(a => a.personId === person.id && a.date === date);
  const rounds = props.state.weighings.filter(w => w.workerId === person.id && w.date === date);
  const [status, setStatus] = useState(existing?.status || (isSunday(date) ? 'off' : ''));
  const [team, setTeam] = useState<Team>(existing?.team || preferredTeam);
  const [source, setSource] = useState(existing?.source || '');
  const [notes, setNotes] = useState(existing?.notes || '');
  const [roundEdit, setRoundEdit] = useState<Weighing | null>(null);
  const [round, setRound] = useState('');
  const [quantity, setQuantity] = useState('');
  const [block, setBlock] = useState('');
  const [weightSource, setWeightSource] = useState(existing?.source || '');
  const [removing, setRemoving] = useState<Weighing | null>(null);
  const [reason, setReason] = useState('');
  const editable = canRecord(props) && (person.kind !== 'staff' || (date === today && !closure(props.state,date) && (person.active || !!existing)));
  const plucker = person.kind === 'casual' && (team === 'tea_pluckers' || rounds.length > 0);
  const canWeigh = existing?.team === 'tea_pluckers' && existing.status === 'present' && !isSunday(date);
  function editRound(item: Weighing) { setRoundEdit(item); setRound(item.round); setQuantity(String(item.kg)); setBlock(item.block); setWeightSource(item.source); }
  function resetRound() { setRoundEdit(null); setRound(''); setQuantity(''); setBlock(''); setWeightSource(source); }
  async function saveAttendance(event: FormEvent) { event.preventDefault(); if (await props.dispatch('attendance.save', { ...(existing ? { id: existing.id } : {}), personId: person.id, date, team, status, source: source.trim(), notes: notes.trim() })) { props.notify('Attendance saved.'); if (!weightSource) setWeightSource(source); } }
  async function saveWeighing(event: FormEvent) { event.preventDefault(); if (!canWeigh) return props.notify('Save Present attendance in Tea pluckers before recording kilograms.', 'error'); if (await props.dispatch('weighing.save', { ...(roundEdit ? { id: roundEdit.id } : {}), workerId: person.id, date, round: round.trim(), kg: Number(quantity), block: block.trim(), source: weightSource.trim() })) { props.notify(roundEdit ? 'Weighing updated.' : 'Weighing round added.'); resetRound(); } }
  async function removeWeighing(event: FormEvent) { event.preventDefault(); if (!removing) return; if (await props.dispatch('weighing.delete', { id: removing.id, reason: reason.trim() })) { if (roundEdit?.id === removing.id) resetRound(); setRemoving(null); setReason(''); props.notify('Weighing removed with its correction reason.'); } }
  return <div className="stack">
    {person.kind === 'staff' && date !== today && <Help>Attendance is locked for this date.</Help>}
    {person.kind === 'staff' && date === today && !person.active && <Help tone="warning">{existing
      ? 'This staff member is inactive. Corrections apply only to this saved date.'
      : 'This staff member is inactive. New attendance cannot be added.'}</Help>}
    {editable ? <form className="stack" onSubmit={saveAttendance}><h3 className="section-heading">Attendance & source book</h3><div className="form-grid"><Field label="Attendance *"><Select required value={status} onChange={e => setStatus(e.target.value)}><option value="">Choose a status</option>{(Object.keys(statusLabels) as AttendanceStatus[]).filter(s => person.kind === 'staff' ? (isSunday(date) ? s === 'off' : s === 'present' || s === 'absent') : s !== 'official' && (!isSunday(date) || s === 'off')).map(s => <option key={s} value={s}>{statusLabels[s]}</option>)}</Select></Field><Field label="Actual work team *"><Select value={team} onChange={e => setTeam(e.target.value as Team)}>{TEAMS.map(t => <option key={t} value={t}>{TEAM_LABELS[t]}</option>)}</Select></Field><Field label="Book / page reference *"><Input required value={source} onChange={e => setSource(e.target.value)} placeholder="e.g. Tea book 2, page 14" /></Field><Field label="Notes"><Input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional attendance note" /></Field></div><div className="form-actions"><Submit busy={props.busy}>Save attendance</Submit></div></form> : <div className="stack"><h3 className="section-heading">Attendance & source book</h3><div className="toolbar"><Badge tone={existing ? 'green' : 'amber'}>{existing ? statusLabels[existing.status] : 'Not entered'}</Badge><span>{TEAM_LABELS[existing?.team || preferredTeam]}</span></div><p className="muted">{existing?.source || 'No source recorded'}{existing?.notes ? ` · ${existing.notes}` : ''}</p></div>}
    {person.kind === 'staff' && <Help>Attendance is recorded for staff separately. It does not create wages in the casual payroll.</Help>}
    {plucker && <div className="stack"><div className="toolbar" style={{ justifyContent: 'space-between' }}><h3 className="section-heading">Plucking rounds</h3><Badge tone="green">{kg(sum(rounds.map(w => w.kg)))} kg recorded</Badge></div>{rounds.length ? <div className="record-list" style={{ display: 'grid', gap: 10 }}>{rounds.map(item => <div className="record-item" key={item.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}><div><strong>{item.round} · {kg(item.kg)} kg</strong><div className="muted" style={{ fontSize: 14 }}>{item.block || 'No block'} · {item.source}</div></div>{editable && <div style={{ display: 'flex', gap: 4 }}><Button type="button" variant="ghost" aria-label={`Edit ${item.round}`} onClick={() => editRound(item)}><Pencil size={16} />Edit</Button><Button type="button" variant="ghost" aria-label={`Remove ${item.round}`} onClick={() => { setRemoving(item); setReason(''); }}><Trash2 size={16} /></Button></div>}</div>)}</div> : <Help>There are no weighing rounds yet. Present attendance alone does not confirm kilograms. Enter an explicit 0 kg round when zero leaf is confirmed.</Help>}
      {editable && <form className="stack" onSubmit={saveWeighing}><h3 className="section-heading">{roundEdit ? 'Correct a weighing round' : 'Add a weighing round'}</h3>{!canWeigh && <Help>First save this person as Present in Tea pluckers. Weighings and attendance must agree.</Help>}<div className="form-grid"><Field label="Round / time *"><Input required value={round} onChange={e => setRound(e.target.value)} placeholder="e.g. Morning or 10:30" /></Field><Field label="Net field kilograms *"><Input required type="number" inputMode="decimal" min="0" step="0.001" value={quantity} onChange={e => setQuantity(e.target.value)} placeholder="0.000" /></Field><Field label="Tea block *"><Input required value={block} onChange={e => setBlock(e.target.value)} placeholder="e.g. River block" /></Field><Field label="Book / page reference *"><Input required value={weightSource} onChange={e => setWeightSource(e.target.value)} placeholder="Supervisor’s plucking book" /></Field></div><div className="form-actions">{roundEdit && <Button type="button" variant="secondary" onClick={resetRound}>Cancel correction</Button>}<Button type="submit" disabled={props.busy || !canWeigh}>{props.busy ? 'Saving…' : roundEdit ? 'Save corrected weighing' : 'Add weighing round'}</Button></div></form>}
    </div>}
    <div className="form-actions"><Button variant="secondary" type="button" disabled={props.busy} onClick={onDone}>Done</Button></div>
    <Modal open={!!removing} onClose={() => { if (!props.busy) setRemoving(null); }} title="Remove a weighing" description="A correction reason is recorded. Leaf already dispatched or paid may need a linked correction instead."><form className="stack" onSubmit={removeWeighing}><p>{removing?.round} · {removing ? kg(removing.kg) : ''} kg</p><Field label="Correction reason *"><textarea className="input" required minLength={3} rows={3} value={reason} onChange={e => setReason(e.target.value)} /></Field><div className="form-actions"><Button type="button" variant="secondary" onClick={() => setRemoving(null)}>Keep weighing</Button><Button type="submit" variant="danger" disabled={props.busy || !reason.trim()}>{props.busy ? 'Removing…' : 'Remove weighing'}</Button></div></form></Modal>
  </div>;
}

export function TeaPage(props: PageProps) {
  const [tab, setTab] = useState<'deliveries' | 'receipts'>('deliveries');
  const [period, setPeriod] = useState<'week' | 'month' | 'day'>(props.recordId ? 'day' : 'week');
  const [month, setMonth] = useState(props.selectedDate.slice(0, 7));
  const [search, setSearch] = useState('');
  const [receiptEditor, setReceiptEditor] = useState<FactoryReceipt | 'new' | null>(null);
  const [receiptDelivery, setReceiptDelivery] = useState<Delivery | null>(null);
  const [viewDelivery, setViewDelivery] = useState<string | null>(props.recordId && props.state.deliveries.some(delivery => delivery.id === props.recordId) ? props.recordId : null);
  const [uploading, setUploading] = useState(false);
  const today = todayKampala();
  const writable = canRecord(props);
  const reportFor = (id:string) => (props.state.dailyPluckingReports||[]).find(r=>r.deliveryId===id);
  const detailsReport = (props.state.dailyPluckingReports||[]).find(r=>r.deliveryId===viewDelivery);
  const query = search.trim().toLowerCase();
  const inPeriod = (record: {date:string}) => period === 'week' ? inWorkWeek(record.date, props.weekStart) : period === 'month' ? record.date.startsWith(month) : record.date === props.selectedDate;
  const periodDeliveries = props.state.deliveries.filter(inPeriod);
  const legacyPending = periodDeliveries.some(d=>!reportFor(d.id)&&loadComparison(props.state,d).pendingKg>0);
  const periodLabel = period === 'week' ? `week-${props.weekStart}` : period === 'month' ? month : props.selectedDate;
  const deliveries = periodDeliveries.filter(d => `${d.code} ${d.transporter} ${d.vehicle} ${d.factory}`.toLowerCase().includes(query)).sort((a, b) => b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
  const receipts = periodReceiptRows(props.state.receipts, periodDeliveries, query);
  const summary = period === 'week' ? getTeaSummary(props.state, undefined, undefined, props.weekStart) : period === 'month' ? getTeaSummary(props.state, month) : getTeaSummary(props.state, undefined, props.selectedDate);
  const details = props.state.deliveries.find(d => d.id === viewDelivery);
  const detailComparison = details ? loadComparison(props.state, details) : null;
  const unallocated = unallocatedFieldKg(props.state.weighings.filter(inPeriod), props.state.deliveries);
  function download() {
    if (tab === 'deliveries') exportCSV(`HORTE-tea-deliveries-${periodLabel}.csv`, deliveryCsv(props.state, deliveries));
    else exportCSV(`HORTE-factory-receipts-${periodLabel}.csv`, receiptCsv(receipts, periodLabel));
  }
  if (!hasRole(props.actor, 'director', 'manager', 'clerk') && props.actor.team !== 'tea_pluckers' && props.actor.team !== 'tea_casuals') return <Empty title="Tea records are outside your team" description="Your assigned team’s work records are available in the daily register." />;
  return <div className="stack"><PageHeading eyebrow="Field to Muzizi Tea Factory" title="Tea & factory" description="Final daily leaf reports supply the field figures automatically. Record Muzizi’s returned receipt against the original date."><Button variant="secondary" onClick={download} disabled={tab === 'deliveries' ? !deliveries.length : !receipts.length}><Download size={17} /> Export</Button>{writable && legacyPending && <Button variant="secondary" onClick={() => {setReceiptDelivery(null);setReceiptEditor('new')}}><ReceiptText size={17} /> Match earlier receipt</Button>}</PageHeading>
    <div className="toolbar" style={{ justifyContent: 'space-between' }}><div className="tabs" role="tablist" aria-label="Tea summary period"><button type="button" role="tab" aria-selected={period === 'week'} className={`tab ${period === 'week' ? 'active' : ''}`} onClick={() => setPeriod('week')}>Weekly overview</button><button type="button" role="tab" aria-selected={period === 'month'} className={`tab ${period === 'month' ? 'active' : ''}`} onClick={() => setPeriod('month')}>Monthly overview</button><button type="button" role="tab" aria-selected={period === 'day'} className={`tab ${period === 'day' ? 'active' : ''}`} onClick={() => setPeriod('day')}>Daily overview</button></div>{period === 'week' ? <WeekPicker props={props} /> : period === 'month' ? <Field label="Dispatch month"><Input type="month" min="1900-01" max={today.slice(0, 7)} value={month} onChange={e => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value) && Number(e.target.value.slice(0, 4)) >= 1900) setMonth(e.target.value); }} /></Field> : <Field label="Dispatch date"><Input type="date" max={today} value={props.selectedDate} onChange={e => { if (e.target.value) props.setSelectedDate(e.target.value); }} /></Field>}</div>
    <div className="stat-grid"><Stat label="Final field weight" value={`${kg(summary.fieldKg)} kg`} note={`${kg(summary.matchedFieldKg)} kg compared with receipts`} icon={<Truck size={21} />} /><Stat label="Factory weight matched" value={summary.matchedFieldKg > 0 ? `${kg(summary.factoryKg)} kg` : '—'} note={summary.matchedFieldKg > 0 ? 'Measured receipt weight, allocated when shared' : 'Waiting for factory receipt coverage'} icon={<Scale size={21} />} /><Stat label="Net weight difference" value={summary.matchedFieldKg > 0 ? `${summary.varianceKg > 0 ? '+' : ''}${kg(summary.varianceKg)} kg` : '—'} note={summary.matchedFieldKg > 0 ? `${number(summary.variancePct ?? 0, 2)}% · ${kg(summary.gainKg)} kg gain / ${kg(summary.lossKg)} kg loss` : 'Only matched quantities are compared'} icon={<Leaf size={21} />} /><Stat label="Awaiting receipt" value={`${kg(summary.pendingKg)} kg`} note="Pending field quantity is never treated as loss" icon={<ReceiptText size={21} />} /></div>
    {!writable && <ReadOnlyNote>The clerk submits daily leaf reports and enters returned factory receipts. This is a read-only management view; select View report to inspect all individual kilograms.</ReadOnlyNote>}
    <Panel><div className="toolbar" style={{ justifyContent: 'space-between' }}><div className="tabs" role="tablist" aria-label="Tea records"><button type="button" role="tab" aria-selected={tab === 'deliveries'} className={`tab ${tab === 'deliveries' ? 'active' : ''}`} onClick={() => setTab('deliveries')}>Daily deliveries <span className="muted">{periodDeliveries.length}</span></button><button type="button" role="tab" aria-selected={tab === 'receipts'} className={`tab ${tab === 'receipts' ? 'active' : ''}`} onClick={() => setTab('receipts')}>Factory receipts</button></div><SearchInput value={search} onChange={setSearch} placeholder={tab === 'deliveries' ? 'Search load, transporter or vehicle' : 'Search receipt or load reference'} /></div>
      {tab === 'deliveries' ? deliveries.length ? <div className="table-wrap"><table className="data-table" style={{ minWidth: 1080 }}><thead><tr><th>Delivery / work date</th><th>Source</th><th className="numeric">Field kg</th><th className="numeric">Matched field kg</th><th className="numeric">Factory kg</th><th className="numeric">Difference</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{deliveries.map(delivery => { const c = loadComparison(props.state, delivery); const report=reportFor(delivery.id);return <tr key={delivery.id}><td><strong>{report?prettyDate(delivery.date):delivery.code}</strong><div className="muted" style={{ fontSize: 14 }}>{report?delivery.code:prettyDate(delivery.date)}</div></td><td>{report?<><Badge tone="green">Daily report</Badge><div className="muted">{report.rows.length} pluckers</div></>:<>{delivery.transporter||'Earlier delivery'}<div className="muted" style={{fontSize:14}}>{delivery.vehicle||'Vehicle not recorded'}</div></>}</td><td className="numeric">{kg(c.fieldKg)}</td><td className="numeric">{c.matchedFieldKg ? kg(c.matchedFieldKg) : '—'}</td><td className="numeric">{c.fieldKg===0?'—':c.matchedFieldKg > 0 ? kg(c.factoryKg) : 'Pending'}{c.allocated && <div><Badge tone="blue">Allocated</Badge></div>}</td><td className="numeric">{c.matchedFieldKg > 0 ? <><strong style={{ color: c.varianceKg < 0 ? '#a44c3e' : 'var(--primary)' }}>{c.varianceKg > 0 ? '+' : ''}{kg(c.varianceKg)} kg</strong><div className="muted" style={{ fontSize: 14 }}>{number(c.variancePct || 0)}%</div></> : '—'}</td><td><Badge tone={c.pendingKg < 0.0005 ? 'green' : 'amber'}>{c.status}</Badge>{c.pendingKg >= 0.0005 && <div className="muted" style={{ marginTop: 5, fontSize: 14 }}>{kg(c.pendingKg)} kg pending</div>}</td><td><Button variant="ghost" aria-label={`View load ${delivery.code}`} onClick={() => setViewDelivery(delivery.id)}><Eye size={16} /> {report?'View report':'View'}</Button>{writable&&report&&c.pendingKg>0&&<Button variant="secondary" disabled={today<=delivery.date||props.busy} onClick={()=>{setReceiptDelivery(delivery);setReceiptEditor('new')}}>{today<=delivery.date?'Receipt due tomorrow':'Enter factory weight'}</Button>}</td></tr>; })}</tbody></table></div> : <Empty title={query ? 'No matching dispatches' : 'Your next load starts here'} description={query ? 'Try another load reference or vehicle.' : 'Create a final daily leaf report in Daily Register → Tea pluckers. The delivery appears here automatically.'}></Empty> : receipts.length ? <div className="table-wrap"><table className="data-table" style={{ minWidth: 930 }}><thead><tr><th>Receipt</th><th>Loads in period</th><th className="numeric">Period field kg</th><th className="numeric">Period factory kg</th><th className="numeric">Original billable kg</th><th>Evidence</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{receipts.map(({receipt, share, loads, split}) => <tr key={receipt.id}><td><strong>{receipt.number}</strong><div className="muted" style={{ fontSize: 14 }}>Factory: {prettyDate(receipt.date)}</div><div className="muted" style={{ fontSize: 14 }}>Received: {prettyDate(receipt.receivedDate)}</div></td><td>{loads.map(code => <div key={code}>{code}</div>)}{receipt.coverage.length > 1 && <Badge tone="blue">{split ? 'Spans periods' : 'Shared receipt'}</Badge>}</td>
        <td className="numeric">{kg(share.fieldKg)}{split && <div className="muted">Full receipt {kg(share.originalFieldKg)} kg</div>}</td>
        <td className="numeric">{kg(share.factoryKg)}{split && <div className="muted">Full receipt {kg(receipt.factoryKg)} kg</div>}</td><td className="numeric">{receipt.billableKg === null ? 'Not recorded' : kg(receipt.billableKg)}</td><td>{receipt.attachmentId ? <a className="btn btn-ghost" href={attachmentUrl(receipt.attachmentId)} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> View receipt</a> : <span className="muted">Not attached</span>}</td><td>{writable && !receipt.coverage.some(c=>reportFor(c.deliveryId)) && <Button variant="ghost" aria-label={`Edit receipt ${receipt.number}`} onClick={() => {setReceiptDelivery(null);setReceiptEditor(receipt)}}><Pencil size={16} /> Edit</Button>}</td></tr>)}</tbody></table></div> : <Empty title={query ? 'No matching receipts' : 'Waiting for factory receipts'} description={query ? 'Try another receipt or load reference.' : 'A dispatch remains pending until its measured factory weight is recorded. Missing receipts do not become weight losses.'}>{writable && !query && legacyPending && <Button onClick={() => {setReceiptDelivery(null);setReceiptEditor('new')}}><Plus size={17} /> Match earlier receipt</Button>}</Empty>}
      {tab === 'receipts' && receipts.some(row => row.split) && <Help>Use the period columns when adding up dispatches. Full receipt and billable figures include loads outside this period.</Help>}
      <Help>The weekly view includes only the selected week. Earlier unfinished records are available in Previous-week drafts. Daily reports and monthly totals follow the original work / delivery date, even when the factory receipt arrives the following day or later. Earlier shared receipts retain their original allocations.</Help>
    </Panel>
    <div className="toolbar muted" style={{ justifyContent: 'space-between', fontSize: 14 }}><span><Leaf size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />{kg(unallocated)} kg of recorded field leaf in this period is not yet allocated to a dispatch.</span><span>Plucker wages use field kilograms.</span></div>
    <Modal open={receiptEditor !== null} onClose={() => { if (!props.busy && !uploading) {setReceiptEditor(null);setReceiptDelivery(null)} }} title={receiptDelivery?'Record returned factory weight':receiptEditor === 'new' ? 'Add factory receipt' : 'Edit factory receipt'} description="Keep measured factory kilograms separate from accepted or billable kilograms." wide>{receiptEditor && <ReceiptForm key={receiptDelivery?.id||(receiptEditor === 'new' ? 'new' : receiptEditor.id)} props={props} dailyDelivery={receiptDelivery||undefined} receipt={receiptEditor === 'new' ? undefined : receiptEditor} onDone={() => {setReceiptEditor(null);setReceiptDelivery(null)}} onUploading={setUploading} />}</Modal>
    <Modal open={!!details} onClose={() => setViewDelivery(null)} title={detailsReport?'Final daily leaf report':details?.code || 'Dispatch details'} description={details ? `${prettyDate(details.date)} · ${details.factory}` : undefined} wide>{details && detailComparison && <div className="stack"><div className="form-grid"><div><span className="muted">{detailsReport?'Submitted by':'Transporter'}</span><p><strong>{detailsReport?.createdByName||details.transporter||'Not recorded'}</strong>{detailsReport?<><br/>{new Date(detailsReport.createdAt).toLocaleString('en-GB',{timeZone:'Africa/Kampala'})} EAT</>:<> · {details.vehicle || 'No vehicle recorded'}</>}</p>{detailsReport&&<Badge tone="green">Final · read only</Badge>}</div><div><span className="muted">Field weight on this load</span><p><strong>{kg(detailComparison.fieldKg)} kg</strong></p></div></div>{details.notes && <Help>{details.notes}</Help>}<h3 className="section-heading">Source plucker weighings</h3>{detailsReport?<><div className="table-wrap"><table className="data-table"><thead><tr><th>Worker ID</th><th>Name</th><th className="numeric">Field kg</th></tr></thead><tbody>{detailsReport.rows.map(r=><tr key={r.workerId}><td>{r.workerNo}</td><td>{r.name}</td><td className="numeric">{kg(r.kg)}</td></tr>)}</tbody><tfoot><tr><th colSpan={2}>Final field total</th><th className="numeric">{kg(detailsReport.totalKg)} kg</th></tr></tfoot></table></div>{detailsReport.source&&<p className="muted">Source: {detailsReport.source}</p>}</>:<div className="table-wrap"><table className="data-table"><thead><tr><th>Worker</th><th>Work date / round</th><th>Source book</th><th className="numeric">Kg on this load</th></tr></thead><tbody>{details.allocations.map(allocation => { const weight = props.state.weighings.find(w => w.id === allocation.weighingId); const person = props.state.people.find(p => p.id === weight?.workerId); return <tr key={allocation.weighingId}><td>{person?.name || 'Unknown worker'}<div className="muted">{person?.workerNo}</div></td><td>{weight ? prettyDate(weight.date) : '—'}<div className="muted">{weight?.round} · {weight?.block}</div></td><td>{weight?.source || '—'}</td><td className="numeric">{kg(allocation.kg)}</td></tr>; })}</tbody></table></div>}<h3 className="section-heading">Factory matching</h3>{detailComparison.fieldKg===0?<Help>No leaf was recorded; no factory receipt is expected.</Help>:detailComparison.receipts.length ? detailComparison.receipts.map(item => <div key={item.receipt.id} className="record-item" style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14 }}><div className="toolbar" style={{ justifyContent: 'space-between' }}><strong>{item.receipt.number}</strong><Badge tone={item.allocated ? 'blue' : 'green'}>{item.allocated ? 'Proportionally allocated' : 'Receipt measurement'}</Badge></div><p>{kg(item.fieldKg)} field kg compared with {kg(item.factoryKg)} factory kg.</p>{item.receipt.attachmentId && <a href={attachmentUrl(item.receipt.attachmentId)} className="btn btn-ghost" target="_blank" rel="noopener noreferrer"><FileText size={16} /> View original receipt</a>}</div>) : <Help>No factory receipt has been matched to this load.</Help>}<Help>{kg(detailComparison.pendingKg)} field kg remains unmatched. The measured receipt is retained unchanged.</Help><div className="form-actions"><Button variant="secondary" onClick={() => setViewDelivery(null)}>Close details</Button></div></div>}</Modal>
  </div>;
}

function ReceiptForm({ props, receipt, dailyDelivery, onDone, onUploading }: { props: PageProps; receipt?: FactoryReceipt; dailyDelivery?: Delivery; onDone: () => void; onUploading: (busy: boolean) => void }) {
  const today = todayKampala();
  const [reference, setReference] = useState(receipt?.number || '');
  const [date, setDate] = useState(receipt?.date || dailyDelivery?.date || cleanDate(props.selectedDate, today));
  const [receivedDate, setReceivedDate] = useState(receipt?.receivedDate || today);
  const [factoryKg, setFactoryKg] = useState(receipt ? String(receipt.factoryKg) : '');
  const [billableKg, setBillableKg] = useState(receipt?.billableKg === null || receipt?.billableKg === undefined ? '' : String(receipt.billableKg));
  const [notes, setNotes] = useState(receipt?.notes || '');
  const [quantities, setQuantities] = useState<Record<string, string>>(dailyDelivery?{[dailyDelivery.id]:String(deliveryFieldKg(dailyDelivery))}:Object.fromEntries((receipt?.coverage || []).map(c => [c.deliveryId, String(c.fieldKg)])));
  const [file, setFile] = useState<File | null>(null);
  const [attachmentId, setAttachmentId] = useState(receipt?.attachmentId || '');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const covered = new Map<string, number>();
  props.state.receipts.filter(r => r.id !== receipt?.id).forEach(r => r.coverage.forEach(c => covered.set(c.deliveryId, (covered.get(c.deliveryId) || 0) + c.fieldKg)));
  const candidates = props.state.deliveries.filter(d=>dailyDelivery?d.id===dailyDelivery.id:!(props.state.dailyPluckingReports||[]).some(r=>r.deliveryId===d.id)).map(delivery => ({ delivery, remaining: Math.max(0, deliveryFieldKg(delivery) - (covered.get(delivery.id) || 0)) })).filter(item => item.delivery.date <= date && (item.remaining > 0.0000001 || Number(quantities[item.delivery.id]) > 0));
  const filtered = candidates.filter(item => `${item.delivery.code} ${item.delivery.vehicle} ${item.delivery.transporter}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => b.delivery.date.localeCompare(a.delivery.date));
  const coverage: ReceiptCoverage[] = Object.entries(quantities).filter(([, value]) => Number(value) > 0).map(([deliveryId, value]) => ({ deliveryId, fieldKg: Number(value) }));
  const totalField = sum(coverage.map(c => c.fieldKg));
  let previewShares: ReturnType<typeof receiptFactoryShares> = [];
  if (coverage.length && factoryKg !== '') {
    try { previewShares = receiptFactoryShares({ id: 'preview', number: reference, date, receivedDate, factoryKg: Number(factoryKg), billableKg: null, coverage }); } catch { /* Incomplete numeric input is validated before submission. */ }
  }
  const invalid = coverage.some(c => { const delivery = props.state.deliveries.find(d => d.id === c.deliveryId); return !delivery || delivery.date > date || c.fieldKg > deliveryFieldKg(delivery) - (covered.get(c.deliveryId) || 0) + 0.0000001; });
  const busy = props.busy || saving;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!coverage.length || invalid) return props.notify('Choose the load quantities covered by this receipt, without exceeding unmatched field kilograms.', 'error');
    if (billableKg !== '' && Number(billableKg) > Number(factoryKg)) return props.notify('Billable kilograms cannot exceed the measured factory kilograms.', 'error');
    if (dailyDelivery&&(today<=dailyDelivery.date||receivedDate<=dailyDelivery.date||date<dailyDelivery.date)) return props.notify('Record the returned receipt from the next day onward, against the original delivery date.','error');
    if (receivedDate < date) return props.notify('The received date must be on or after the factory date.', 'error');
    if (file && file.size > 10 * 1024 * 1024) return props.notify('Please choose a receipt file smaller than 10 MB.', 'error');
    if(dailyDelivery&&!window.confirm('Submit this factory receipt? The factory figure will be locked and compared with the original daily field report.'))return;
    setSaving(true); onUploading(true);
    try {
      let attachment = attachmentId;
      if (file) { attachment = await uploadFile(file); setAttachmentId(attachment); setFile(null); }
      if (await props.dispatch('receipt.save', { ...(receipt ? { id: receipt.id } : {}), number: reference.trim(), date, receivedDate, factoryKg: Number(factoryKg), billableKg: billableKg === '' ? null : Number(billableKg), coverage, ...(attachment ? { attachmentId: attachment } : {}), notes: notes.trim() })) { props.notify(receipt ? 'Factory receipt updated.' : 'Factory receipt recorded and matched.'); onDone(); }
    } catch (error) { props.notify(error instanceof Error ? error.message : 'The receipt could not be uploaded. Please try again.', 'error'); }
    finally { setSaving(false); onUploading(false); }
  }
  return <form className="stack" onSubmit={save}>{dailyDelivery&&<Help><strong>Delivery date: {prettyDate(dailyDelivery.date)}</strong><br/>Final field figure: {kg(deliveryFieldKg(dailyDelivery))} kg · Locked from the daily report. Enter the factory measurement exactly as shown on the returned receipt.</Help>}<div className="form-grid"><Field label="Factory receipt number *"><Input required value={reference} onChange={e => setReference(e.target.value)} placeholder="Reference printed on the receipt" /></Field><Field label="Factory weighing date *"><Input required type="date" min={dailyDelivery?.date} max={today} value={date} onChange={e => setDate(e.target.value)} /></Field><Field label="Date receipt received *"><Input required type="date" min={dailyDelivery?(date>dailyDelivery.date?date:addDays(dailyDelivery.date,1)):date} max={today} value={receivedDate} onChange={e => setReceivedDate(e.target.value)} /></Field><Field label="Measured factory kilograms *" hint="The actual net weight on the receipt."><Input required type="number" inputMode="decimal" min="0" step="0.001" value={factoryKg} onChange={e => setFactoryKg(e.target.value)} placeholder="0.000" /></Field><Field label="Accepted / billable kilograms" hint="Optional. Used for sale settlement, not weight variance."><Input type="number" inputMode="decimal" min="0" max={factoryKg === '' ? undefined : Number(factoryKg)} step="0.001" value={billableKg} onChange={e => setBillableKg(e.target.value)} placeholder="Leave blank if not stated" /></Field>{props.actor.online ? <p className="muted">Keep the original receipt and enter its reference. File uploads are available only on the local server.</p> : <Field label="Original receipt file" hint="JPG, PNG, WebP or PDF · maximum 10 MB"><Input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" disabled={busy} onChange={e => setFile(e.target.files?.[0] || null)} /></Field>}</div>{attachmentId && <a className="btn btn-ghost" style={{ alignSelf: 'flex-start' }} href={attachmentUrl(attachmentId)} target="_blank" rel="noopener noreferrer"><FileText size={16} /> View attached receipt</a>}
    {!dailyDelivery&&<><div className="toolbar" style={{ justifyContent: 'space-between' }}><h3 className="section-heading">Which field loads does it cover?</h3><Badge tone="green">{kg(totalField)} field kg selected</Badge></div><SearchInput value={search} onChange={setSearch} placeholder="Search load reference, truck or transporter" />
    {filtered.length ? <div style={{ display: 'grid', gap: 10, maxHeight: 380, overflowY: 'auto' }}>{filtered.map(({ delivery, remaining }) => <div key={delivery.id} style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 10, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><label style={{ display: 'flex', gap: 12, alignItems: 'center', flex: '1 1 240px' }}><input type="checkbox" checked={Number(quantities[delivery.id] || 0) > 0} onChange={e => setQuantities(current => ({ ...current, [delivery.id]: e.target.checked ? String(Number(remaining.toFixed(3))) : '' }))} /><span><strong>{delivery.code}</strong><span className="muted" style={{ display: 'block', fontSize: 14 }}>{prettyDate(delivery.date)} · {delivery.vehicle || delivery.transporter}</span><span className="muted" style={{ display: 'block', fontSize: 14 }}>{kg(remaining)} field kg unmatched</span></span></label><Field label="Field kg covered *"><Input type="number" inputMode="decimal" min="0" max={Number(remaining.toFixed(3))} step="0.001" style={{ width: 150 }} value={quantities[delivery.id] || ''} onChange={e => setQuantities(current => ({ ...current, [delivery.id]: e.target.value }))} aria-label={`Field kilograms covered from ${delivery.code}`} placeholder="0" /></Field></div>)}</div> : <Empty title="No unmatched loads found" description="Create a dispatch first, or change the factory date and search. A receipt cannot cover more leaf than the remaining unmatched field quantity." />}</>}
    {invalid && <Help tone="error">Check selected load quantities. They must be dispatched on or before the factory date and cannot exceed remaining unmatched field kilograms.</Help>}
    {coverage.length > 0 && factoryKg !== '' && <div className="receipt-preview" style={{ background: 'rgba(32, 107, 76, 0.05)', borderRadius: 12, padding: 16 }}><div className="toolbar" style={{ justifyContent: 'space-between' }}><strong>Weight comparison</strong><Badge tone={Number(factoryKg) - totalField < 0 ? 'amber' : 'green'}>{Number(factoryKg) - totalField > 0 ? '+' : ''}{kg(Number(factoryKg) - totalField)} kg</Badge></div><p className="muted">{kg(totalField)} field kg · {kg(Number(factoryKg))} measured factory kg</p>{coverage.length > 1 && <><Help>This receipt covers several loads. The measured total remains unchanged; the factory quantity below is allocated by each load’s share of the covered field weight.</Help>{coverage.map(c => <div key={c.deliveryId} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, paddingTop: 8 }}><span>{props.state.deliveries.find(d => d.id === c.deliveryId)?.code}</span><span className="numeric">{previewShares.find(part => part.deliveryId === c.deliveryId) ? kg(previewShares.find(part => part.deliveryId === c.deliveryId)!.factoryKg) : '—'} kg allocated</span></div>)}</>}</div>}
    <Field label="Notes / rejection details"><textarea className="input" rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Record any rejection or adjustment shown on the original receipt." /></Field><div className="form-actions"><Button type="button" variant="secondary" disabled={busy} onClick={onDone}>Cancel</Button><Button type="submit" disabled={busy || !coverage.length || invalid}>{busy ? file ? 'Uploading receipt…' : 'Saving…' : receipt ? 'Save receipt changes' : 'Record factory receipt'}</Button></div></form>;
}
