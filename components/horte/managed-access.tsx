'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, LogOut, UserRoundCog } from 'lucide-react';
import { estateRole, type AccountHistory } from '@/lib/account-access';
import { suspensionWarnings } from '@/lib/estate-settings';
import type { Member, PageProps } from '@/lib/types';
import { Badge, Button, Field, Help, Input, Modal, Panel, Submit } from './ui';

const labels = {assign:'Assign employee',reset:'Reset password',replace:'Replace employee',suspend:'Suspend account',logout:'Force logout'};
type Task = {role:'manager'|'clerk';action:keyof typeof labels;member?:Member};
const stamp = (iso:string) => new Date(iso).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Kampala'});
const heading = (role:Task['role']) => role === 'manager' ? 'Manager' : 'Clerk';

function DirectorSecurity({enabled}:{enabled:boolean}) {
  const [open,setOpen]=useState(false);
  const [factor,setFactor]=useState<{factorId:string;secret:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  function close(){if(!busy){setOpen(false);setFactor(undefined);setError('');}}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    setBusy(true);setError('');
    try {
      const body=factor ? {action:'verifyFactor',factorId:factor.factorId,code:form.get('code')} :
        {action:'enrollFactor',password:form.get('current')};
      const res=await fetch('/api/auth/accounts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const data=await res.json();
      if(!res.ok)throw Error(data.error || 'Verification failed.');
      if(factor){window.location.reload();return;}
      setFactor(data);
    }catch(e){setError(e instanceof Error ? e.message : 'Check your connection.');}
    finally{setBusy(false);}
  }
  return <>
    {enabled ? <Badge tone="green">Authenticator enabled</Badge> :
      <Button variant="secondary" onClick={()=>setOpen(true)}>Set up two-factor sign-in</Button>}
    {open && <Modal open onClose={close} title="Protect the director login">
      <form className="stack" onSubmit={submit} key={factor?.factorId || 'start'}>
        {!factor ? <>
          <Help>You’ll need an authenticator app each time you sign in. Keep a secure backup of your authenticator before changing phones.</Help>
          <Field label="Current HORTE password"><Input type="password" name="current" required autoComplete="current-password"/></Field>
        </> : <>
          <p>In your authenticator, add a time-based account named HORTE and enter this setup key. Keep it private.</p>
          <code style={{overflowWrap:'anywhere'}}>{factor.secret}</code>
          <Field label="Six-digit code"><Input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required/></Field>
        </>}
        {error && <div role="alert">{error}</div>}
        <div className="form-actions"><Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
          <Submit busy={busy}>{factor?'Verify and enable':'Continue'}</Submit></div>
      </form>
    </Modal>}
  </>;
}

export function ManagedAccess({state,actor,notify,busy,onCredentialsChanged}:PageProps & {onCredentialsChanged?:()=>Promise<void>}) {
  const [task,setTask] = useState<Task>();
  const [saving,setSaving] = useState(false);
  const [password,setPassword] = useState('');
  const [reveal,setReveal] = useState(false);
  const [error,setError] = useState('');
  const [history,setHistory] = useState<AccountHistory[]>();
  const [version,setVersion] = useState(0);
  const [offline,setOffline] = useState(false);
  const [authenticator,setAuthenticator]=useState<boolean>();
  const disabled = busy || saving;
  const credentials = task && ['assign','replace','reset'].includes(task.action);
  const member = task?.member;
  const warnings = member && ['suspend','replace'].includes(task!.action) ? suspensionWarnings(state,member) : [];
  useEffect(()=>{
    const controller=new AbortController();
    fetch('/api/auth/accounts',{cache:'no-store',signal:controller.signal}).then(async res=>{
      if(!res.ok) throw Error();
      const info=await res.json();
      if(!controller.signal.aborted){setHistory(info.history);setOffline(!info.invitations);setAuthenticator(info.authenticator);}
    }).catch(()=>{if(!controller.signal.aborted) setOffline(true);});
    return ()=>controller.abort();
  },[version]);
  function change(next?:Task) {
    setError('');setPassword('');setReveal(false);setTask(next);
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!task || disabled) return;
    const form=new FormData(event.currentTarget);
    setSaving(true);setError('');
    try {
      const res=await fetch('/api/auth/accounts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        action:task.action,role:task.role,email:member?.email || form.get('email'),name:form.get('name'),
        expectedSince:member?.accessSince ?? null,...(credentials && {password}),
      })});
      const data=await res.json();
      if(!res.ok || !data.ok) throw Error(data.error || 'Could not update this account.');
      notify(credentials ? 'Temporary password set. Share it privately with the employee.' : 'Access updated.');
      change();
    } catch(e) {setError(e instanceof Error ? e.message : 'Check the connection and refresh.');}
    finally {setSaving(false);setVersion(v=>v+1);await onCredentialsChanged?.();}
  }
  return <Panel className="managed-access">
    <div className="toolbar"><div><h2>User accounts</h2><p>Estate email addresses stay with their roles. Each employee has a separate work history.</p></div>
      <Button variant="secondary" disabled={disabled} onClick={()=>{setVersion(v=>v+1);void onCredentialsChanged?.();}}>Refresh</Button></div>
    <div className="panel-pad stack">
      {offline && <Help tone="warning">Account setup is unavailable. Check the server configuration. You can still suspend a login.</Help>}
      <div className="managed-owner"><div><strong>Director</strong><p>{actor.email}</p></div><Badge tone="green">Estate owner</Badge>
        {authenticator!==undefined && <DirectorSecurity enabled={authenticator}/>}</div>
      <div className="managed-grid">{(['manager','clerk'] as const).map(role=>{
        const same=state.members.filter(m=>estateRole(m)===role);
        const current=same.find(m=>m.active) || same.find(m=>m.assignedAt) || same.at(-1);
        const logins=history?.find(h=>h.email===current?.email)?.logins || [];
        const currentLogins=logins.filter(d=>!current?.assignedAt || d>=current.assignedAt);
        const open=(action:Task['action'])=>change({action,role,member:current});
        return <section className="managed-card" key={role}>
          <div className="managed-owner"><h3>{heading(role)}</h3><Badge tone={current?.active ? current.temporaryUntil ? 'amber':'green':'neutral'}>
            {!current ? 'Unassigned' : !current.active ? 'Suspended' : current.temporaryUntil ? current.temporaryUntil<Date.now()?'Password expired':'First login pending':'Active'}
          </Badge></div>
          {current ? <>
            <div><strong>{current.name}</strong><p>{current.email}</p></div>
            <small>{current.assignedAt && 'Assigned '+stamp(current.assignedAt)+' · '}{currentLogins.length ? 'Last sign-in '+stamp(currentLogins[0]) : 'No sign-in recorded'}</small>
            <div className="heading-actions">
              <Button variant="secondary" disabled={disabled || offline} onClick={()=>open('reset')}><KeyRound/>{current.active?'Reset password':'Reactivate with password'}</Button>
              <Button variant="secondary" disabled={disabled || offline} onClick={()=>open('replace')}><UserRoundCog/>Replace employee</Button>
              {current.active && <><Button variant="ghost" disabled={disabled} onClick={()=>open('logout')}><LogOut/>Force logout</Button>
              <Button variant="danger" disabled={disabled} onClick={()=>open('suspend')}>Suspend</Button></>}
            </div>
            <details><summary>Account history</summary>
              {state.audit.filter(a=>a.action.startsWith('account.') && a.action!=='account.lock').flatMap(a=>{
                const after=JSON.parse(a.detail).after as Member;
                if(after.email!==current.email) return [];
                const action=a.action.slice(8);
                return [<p key={a.id}>{stamp(a.at)} · {after.name} · {action==='activate'?'Personal password set':labels[action as keyof typeof labels]}</p>];
              }).reverse()}
              {logins.map((d,i)=><p key={i}>Signed in · {stamp(d)}</p>)}
            </details>
          </> : <><p>Use a dedicated estate mailbox controlled by the director.</p>
            <Button disabled={disabled || offline} onClick={()=>open('assign')}>Assign {role}</Button></>}
        </section>;
      })}</div>
      <Help>Share only the temporary HORTE password. Keep mailbox passwords and recovery details with the director. Temporary passwords expire in 24 hours.</Help>
    </div>
    {task && <Modal open onClose={()=>{if(!saving)change();}} title={labels[task.action]} description={heading(task.role)+(member?' · '+member.email:'')}>
      <form className="stack" onSubmit={submit}>
        {member && <p>Current employee · <strong>{member.name}</strong></p>}
        {warnings.length>0 && <Help tone="warning"><strong>Handover checks</strong><ul>{warnings.map((w,i)=><li key={i}>{w.detail}</li>)}</ul></Help>}
        {task.action==='replace' && <Help>The current employee loses access. Earlier transactions and cash responsibilities stay under their name. Review open transfers separately.</Help>}
        {task.action==='logout' && <Help>All current sessions lose access. This employee can sign back in using their existing password.</Help>}
        {task.action==='suspend' && <Help tone="warning">Block sign-in and end current sessions. Existing records are preserved.</Help>}
        {(task.action==='assign'||task.action==='replace') && <Field label="New employee’s full name"><Input name="name" required maxLength={150}/></Field>}
        {task.action==='assign' && <Field label="Estate email" hint="Check the spelling. This address stays with the role."><Input name="email" type="email" autoComplete="off" required maxLength={254}/></Field>}
        {credentials && <>
          <Field label="Temporary HORTE password" hint="12–128 characters. The employee must choose a new password before opening HORTE.">
            <Input type={reveal?'text':'password'} autoComplete="new-password" required minLength={12} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/>
          </Field>
          <div className="heading-actions">
            <Button type="button" variant="secondary" onClick={()=>{setPassword('H7!'+Array.from(crypto.getRandomValues(new Uint8Array(10)),n=>n.toString(16).padStart(2,'0')).join(''));setReveal(true);}}>Generate password</Button>
            <Button type="button" variant="ghost" onClick={()=>setReveal(!reveal)}>{reveal?'Hide':'Show'} password</Button>
          </div>
          <Help>Note the password before saving. It cannot be displayed again.</Help>
        </>}
        {error && <div role="alert">{error}</div>}
        <div className="form-actions"><Button type="button" variant="secondary" disabled={saving} onClick={()=>change()}>Cancel</Button><Submit busy={disabled}>{labels[task.action]}</Submit></div>
      </form>
    </Modal>}
  </Panel>;
}
