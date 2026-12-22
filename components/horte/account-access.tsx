'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { estateRole, hasSeat, type AccountHistory } from '@/lib/account-access';
import type { Member, PageProps } from '@/lib/types';
import { Badge, Button, Field, Help, Input, Modal, Panel, Select, Submit } from './ui';

const time = (date: string) => new Date(date).toLocaleString('en-GB', { dateStyle:'medium', timeStyle:'short', timeZone:'Africa/Kampala' });
type Info = { invitations: boolean; history: AccountHistory[] };

export function AccountAccess({ actor, state, busy, dispatch, notify }: PageProps) {
  const [editing,setEditing] = useState<Member | null>(null);
  const [info,setInfo] = useState<Info | null>(null);
  const [refresh,setRefresh] = useState(0);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const members = state.members;
  const online = !!actor.online;
  useEffect(() => {
    if (!online || !actor.isOwner) return;
    const controller = new AbortController();
    fetch('/api/auth/accounts',{cache:'no-store',signal:controller.signal}).then(async res => {
      if (!res.ok) throw new Error();
      const result = await res.json();
      if (!controller.signal.aborted) {setInfo(result);setError('');}
    }).catch(() => { if (!controller.signal.aborted) setError('Could not load recent sign-ins. Refresh to retry.'); });
    return () => controller.abort();
  },[online,actor.isOwner,refresh]);
  const available = (['manager','clerk'] as const).filter(r => !members.some(m => m.active && estateRole(m) === r));
  const director = actor.email.toLowerCase();
  async function send(email: string) {
    if (pending || !window.confirm('Send a HORTE invitation to ' + email + '?')) return;
    setPending(true);
    try {
      const r = await fetch('/api/auth/accounts',{method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'invite', email})});
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Could not confirm invitation.');
      notify('Supabase accepted the invitation for ' + email + '.');
      setRefresh(v => v + 1);
    } catch (cause) { notify(cause instanceof Error ? cause.message : 'Check email delivery before retrying.','error'); }
    finally { setPending(false); }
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
        {online && <Button variant="secondary" onClick={() => setRefresh(v=>v+1)}>Refresh</Button>}
        <Button disabled={busy || !available.length} onClick={()=>setEditing({email:'', name:'',roles:[],active:true})}>Assign account</Button>
      </div>
    </div>
    {error && <Help>{error}</Help>}
    {online && info && !info.invitations && <Help>Email invitations need the server secret in Netlify. Existing confirmed users can still sign in after assignment.</Help>}
    <div className="table-wrap"><table className="data-table"><thead><tr><th>Account</th><th>Role</th><th>Access</th>
      {online && <th>Sign-ins · Uganda time</th>}<th>Manage</th></tr></thead><tbody>
      {members.map(m => {
        const owner = director === m.email.toLowerCase();
        const role = estateRole(m);
        const allowed = owner || hasSeat(members,m.email);
        const record = info?.history.find(h => h.email === m.email);
        const logins = record?.logins || [];
        return <tr key={m.email}><td><strong>{m.name}</strong><small>{m.email}</small></td>
          <td>{owner ? 'Director' : role === 'clerk' ? 'Clerk' : role === 'manager' ? 'Manager' : 'Legacy assignment'}</td>
          <td><Badge tone={allowed ? 'green' : 'neutral'}>{allowed ? 'Active' : m.active ? 'Blocked' : 'Suspended'}</Badge>
            {online && allowed && <small>{owner || logins.length ? 'Email verified' : record?.invitedAt ? 'Invited ' + time(record.invitedAt) : 'Awaiting first sign-in'}</small>}</td>
          {online && <td>{logins.length ? <details><summary>{time(logins[0])}</summary>
            {logins.slice(1).map((d,i) => <small key={i}>{time(d)}</small>)}</details> : '—'}</td>}
          <td>{owner ? 'Estate owner' : <div className="heading-actions">
            {online && allowed && !logins.length && <Button disabled={!info?.invitations || busy || pending} onClick={()=>void send(m.email)}>{record?.invitedAt ? 'Resend invitation' : 'Send invitation'}</Button>}
            {m.active ? <Button variant="secondary" disabled={busy || pending} onClick={()=>{
              if (window.confirm('Suspend ' + m.email + '? Their previous records will be kept.'))
                void dispatch('member.save',{email:m.email,name:m.name,roles:m.roles,active:false});
            }}>Suspend</Button> : <Button variant="secondary" disabled={!available.length || busy} onClick={()=>setEditing(m)}>Reassign</Button>}
          </div>}</td></tr>;
      })}
    </tbody></table></div>
    <div className="panel-pad"><Help>To replace an employee, suspend the old account first. Keep the employee’s staff record for payroll history.
      {online && ' Assign the new email first, then send an invitation. Sign-in history shows up to ten successful HORTE logins per account.'}</Help></div>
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
