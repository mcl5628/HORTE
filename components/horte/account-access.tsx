'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { estateRole, hasSeat, type AccountHistory } from '@/lib/account-access';
import { suspensionWarnings, type SettingsNavigate } from '@/lib/estate-settings';
import type { Member, PageProps } from '@/lib/types';
import { Badge, Button, Field, Help, Input, Modal, Panel, Select, Submit } from './ui';

const time = (date: string) => new Date(date).toLocaleString('en-GB', { dateStyle:'medium', timeStyle:'short', timeZone:'Africa/Kampala' });
type Info = { invitations: boolean; history: AccountHistory[] };
const validDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
function validInfo(value: Info) {
  return typeof value?.invitations === 'boolean' && Array.isArray(value.history) &&
    value.history.every(row => typeof row?.email === 'string' && Array.isArray(row.logins) &&
      row.logins.every(validDate) && (row.invitedAt == null || validDate(row.invitedAt)));
}

export function AccountAccess({ actor, state, busy, dispatch, notify, onNavigate }: PageProps & {onNavigate?: SettingsNavigate}) {
  const [editing,setEditing] = useState<Member | null>(null);
  const [suspending,setSuspending] = useState('');
  const [result,setResult] = useState<{key:string; info:Info | null} | null>(null);
  const [refresh,setRefresh] = useState(0);
  const [pending,setPending] = useState(false);
  const members = state.members;
  const online = !!actor.online;
  const key = JSON.stringify([actor.id, online, refresh, members.map(m => [m.email,m.active,m.accessSince])]);
  const loading = online && result?.key !== key;
  const info = !loading && online ? result?.info : null;
  const unavailable = online && !loading && !info;
  const selected = members.find(m => m.active && m.email === suspending && m.email.toLowerCase() !== actor.email.toLowerCase());
  const warnings = selected ? suspensionWarnings(state, selected) : [];
  useEffect(() => {
    if (!online || !actor.isOwner) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setResult({key,info:null});
    }, 15000);
    fetch('/api/auth/accounts',{cache:'no-store',signal:controller.signal}).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!validInfo(data)) throw new Error();
      if (!controller.signal.aborted) setResult({key,info:data});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({key,info:null});
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  },[online,actor.isOwner,key]);
  const available = (['manager','clerk'] as const).filter(r => !members.some(m => m.active && estateRole(m) === r));
  const director = actor.email.toLowerCase();
  async function send(email: string) {
    if (!info?.invitations || busy || pending || !window.confirm('Send a HORTE invitation to ' + email + '?')) return;
    setPending(true);
    try {
      const r = await fetch('/api/auth/accounts',{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'invite', email})});
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Could not confirm invitation.');
      notify('Supabase accepted the invitation for ' + email + '.');
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Check email delivery before retrying.','error'); }
    finally { setPending(false); setRefresh(v => v + 1); }
  }
  async function suspend() {
    if (!selected || busy || pending) return;
    const {email,name,roles} = selected;
    if (await dispatch('member.save',{email,name,roles,active:false})) setSuspending('');
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email')).trim().toLowerCase();
    const role = String(data.get('role'));
    if (email === director) return notify('The owner account is reserved for the director.','error');
    if (await dispatch('member.save',{email,name:data.get('name'),roles:[role],active:true})) {
      setEditing(null);
      setRefresh(v => v+1);
    }
  }
  return <Panel>
    <div className="toolbar"><div><h2>User accounts</h2><p>One director, one manager and one clerk. Supervisors keep their books.</p></div>
      <div className="heading-actions">
        {online && <Button variant="secondary" disabled={loading || pending} onClick={() => setRefresh(v=>v+1)}>{loading ? 'Refreshing…' : 'Refresh'}</Button>}
        <Button disabled={busy || !available.length} onClick={()=>setEditing({email:'', name:'',roles:[],active:true})}>Assign account</Button>
      </div>
    </div>
    {unavailable && <Help tone="warning">Sign-in history and invitation status are unavailable. Select Refresh to retry. Account access controls still work.</Help>}
    {online && info && !info.invitations && <Help>Email invitations need the server secret in Netlify. Existing confirmed users can still sign in after assignment.</Help>}
    <div className="table-wrap"><table className="data-table"><thead><tr><th>Account</th><th>Role</th><th>Access</th>
      {online && <th>Sign-ins · Uganda time</th>}<th>Manage</th></tr></thead><tbody>
      {members.map(m => {
        const owner = director === m.email.toLowerCase();
        const role = estateRole(m);
        const allowed = owner || hasSeat(members,m.email);
        const record = info?.history.find(h => h.email.toLowerCase() === m.email.toLowerCase());
        const logins = record?.logins || [];
        return <tr key={m.email}><td><strong>{m.name}</strong><small>{m.email}</small></td>
          <td>{owner ? 'Director' : role === 'clerk' ? 'Clerk' : role === 'manager' ? 'Manager' : 'Legacy assignment'}</td>
          <td><Badge tone={allowed ? 'green' : 'neutral'}>{allowed ? 'Active' : m.active ? 'Blocked' : 'Suspended'}</Badge>
            {info && allowed && <small>{owner || logins.length ? 'Email verified' : record?.invitedAt ? 'Invited ' + time(record.invitedAt) : 'Awaiting first sign-in'}</small>}</td>
          {online && <td>{loading ? 'Loading…' : unavailable ? 'Unavailable' : logins.length ? <details><summary>{time(logins[0])}</summary>
            {logins.slice(1).map((d,i) => <small key={i}>{time(d)}</small>)}</details> : '—'}</td>}
          <td>{owner ? 'Estate owner' : <div className="heading-actions">
            {info && allowed && !logins.length && <Button disabled={!info.invitations || busy || pending} onClick={()=>void send(m.email)}>{record?.invitedAt ? 'Resend invitation' : 'Send invitation'}</Button>}
            {m.active ? <Button variant="secondary" disabled={busy || pending} onClick={()=>setSuspending(m.email)}>Suspend</Button> :
              <Button variant="secondary" disabled={!available.length || busy} onClick={()=>setEditing(m)}>Reassign</Button>}
          </div>}</td></tr>;
      })}
    </tbody></table></div>
    <div className="panel-pad"><Help>To replace an employee, suspend the old account first. Keep the employee’s staff record for payroll history.
      {online && ' Assign the new email first, then send an invitation. Sign-in history shows up to ten successful HORTE logins per account.'}</Help></div>
    {selected && <Modal open onClose={()=>setSuspending('')} title={'Suspend ' + selected.name + '?'}
      description={selected.email + ' will immediately lose access. Earlier records will be kept.'}>
      <div className="stack">
        {warnings.length > 0 && <>
          <Help tone="warning">Review outstanding items before changing managers. Suspension leaves balances and approvals unchanged. You can suspend access immediately if needed.</Help>
          <ul className="stack" style={{paddingLeft:18,overflowWrap:'anywhere'}}>
            {warnings.map(({detail,view,target},i) => <li key={i}>{detail}
              {view && onNavigate && <div><Button variant="secondary" disabled={busy} onClick={()=>onNavigate(view,target)}>
                {view === 'production' ? 'Review livestock proceeds' : target?.payrollTab === 'cash' ? 'Review payroll cash' : 'Review transfers'}
              </Button></div>}
            </li>)}
          </ul>
        </>}
        {selected.roles.includes('manager') && <p>Check the handover of cash, books and pending work. Assign a replacement and verify any outstanding transfers after suspension.</p>}
        <div className="form-actions">
          <Button variant="secondary" disabled={busy} onClick={()=>setSuspending('')}>Cancel</Button>
          <Button disabled={busy || pending} onClick={()=>void suspend()}>Suspend now</Button>
        </div>
      </div>
    </Modal>}
    {editing && <Modal open onClose={()=>setEditing(null)} title="Assign estate access"
      description={online ? 'Check the email carefully. This grants access to its confirmed owner. Send the invitation after saving.' : 'Set up the local password after assigning the role.'}>
      <form className="stack" onSubmit={save}>
        <Field label="Full name"><Input name="name" defaultValue={editing.name} required maxLength={150}/></Field>
        <Field label="Personal email"><Input type="email" name="email" required defaultValue={editing.email} readOnly={!!editing.email}/></Field>
        <Field label="Role"><Select required name="role" defaultValue={available.find(r=>editing.roles.includes(r)) || available[0]}>
          {available.map(r=><option key={r} value={r}>{r==='manager'?'Manager':'Clerk'}</option>)}</Select></Field>
        <div className="form-actions"><Button type="button" variant="secondary" onClick={()=>setEditing(null)}>Cancel</Button><Submit busy={busy}>Assign access</Submit></div>
      </form>
    </Modal>}
  </Panel>;
}
