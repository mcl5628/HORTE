'use client';

import { FormEvent, useEffect, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { AlertCircle, KeyRound, LoaderCircle, LogIn, RefreshCw, ShieldCheck } from 'lucide-react';
import type { Member, PageProps } from '@/lib/types';
import { Badge, Button, Empty, Field, Help, Input, Modal, Panel } from './ui';

type AuthStatus = { online?: boolean; setupRequired: boolean; activationPending?: boolean; user: { id: string; email: string; name: string } | null };
type LocalAccount = { email: string; name: string; hasLogin: boolean };
type ApiResult = { ok?: boolean; error?: string; changeRequired?:boolean;passwordChanged?:boolean;factorRequired?:boolean };
const passwordHint = 'Use a long, unique password of 10–256 characters.';

async function readResponse<T>(response: Response): Promise<T & { error?: string }> {
  try { return await response.json() as T & { error?: string }; }
  catch { throw new Error('The HORTE server could not complete this request. Check that it is running, then try again.'); }
}

export function LocalAuth({ onAuthenticated, expired = false }: { onAuthenticated: () => Promise<void>; expired?: boolean }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [changing,setChanging]=useState(false);
  const [personal,setPersonal]=useState('');
  const [factor,setFactor]=useState(false);
  const [code,setCode]=useState('');
  const [notice,setNotice]=useState('');

  async function checkStatus(signal?: AbortSignal) {
    setLoading(true); setError('');
    try {
      const response = await fetch('/api/auth', { cache: 'no-store', signal });
      const data = await readResponse<AuthStatus>(response);
      if (!response.ok || typeof data.setupRequired !== 'boolean') throw new Error(data.error || 'Sign-in could not be opened. Please retry.');
      setStatus(expired ? { ...data, user: null } : data);
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'The HORTE server could not be reached.');
    } finally { if (!signal?.aborted) setLoading(false); }
  }

  useEffect(() => { const controller = new AbortController(); void checkStatus(controller.signal); return () => controller.abort(); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!status || busy) return;
    if ((status.setupRequired || changing) && (changing ? personal : password) !== confirmation) { setError('The passwords do not match. Enter them again.'); return; }
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: status.setupRequired ? 'setup' : 'login', ...(status.setupRequired ? { name: name.trim() } : {}), email: email.trim(), password, ...(changing && {newPassword:personal}), ...(factor && {code}) }) });
      const data = await readResponse<ApiResult>(response);
      if(response.ok && data.factorRequired){setFactor(true);setNotice('Enter the six-digit code from your authenticator.');return;}
      if(response.ok && data.changeRequired){setChanging(true);setNotice('Choose a private password of at least 12 characters.');return;}
      if(response.ok && data.passwordChanged){
        setChanging(false);setPersonal('');setPassword('');setConfirmation('');setNotice('Password saved. Sign in with your new password.');return;
      }
      if (!response.ok || !data.ok) {
        if (status.setupRequired && response.status === 409) { await checkStatus(); setPassword(''); setConfirmation(''); }
        throw new Error(data.error || 'Sign-in was not completed. Please retry.');
      }
      setPassword(''); setConfirmation('');
      await onAuthenticated();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The HORTE server could not be reached.'); }
    finally { setBusy(false); }
  }

  async function switchAccount() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) });
      const data = await readResponse<ApiResult>(response);
      if (!response.ok || !data.ok) throw new Error(data.error || 'Sign-out was not completed. Please retry.');
      await checkStatus();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The HORTE server could not be reached.'); }
    finally { setBusy(false); }
  }

  if (loading) return <div className="loading-screen"><LoaderCircle className="spin" size={28} /><strong>Preparing sign-in</strong><span>Checking the estate connection…</span></div>;
  if (status?.activationPending && !error) return <div className="loading-screen">
    <Image src="/horte-logo.webp" alt="HORTE" width={180} height={100} unoptimized priority />
    <strong>Estate database connected</strong>
    <span>Online sign-in will open once the director account is ready.</span>
    <Button variant="secondary" onClick={() => void checkStatus()}><RefreshCw/>Check again</Button>
  </div>;
  if (!status || status.activationPending) return <Panel className="settings-card"><div className="stack"><h1>Connect to your estate</h1><p role="alert">{error}</p><div className="heading-actions"><Button onClick={() => void checkStatus()}><RefreshCw />Try again</Button></div></div></Panel>;

  return <div className="horte-auth">
    <section className="horte-auth-form">
      <div className="horte-login-brand">
        <Image src="/horte-logo.webp" alt="HORTE — Hippos of the River Tea Estate" width={1685} height={933} unoptimized className="horte-brand-image" priority />
      </div>
      <h1>{changing?'Set your password':factor?'Verify your sign-in':status.setupRequired ? 'Create your owner account' : expired ? 'Session expired' : 'Welcome back'}</h1>
      {!status.user && <p className="horte-auth-subtitle">{notice || (status.setupRequired
        ? 'Set up the first account for this local installation.'
        : expired ? 'HORTE signs you out after 5 minutes of inactivity. Sign in again to continue.'
        : 'Sign in to your estate workspace.')}</p>}
      {status.user ? <div className="stack horte-auth-fields"><p>Signed in as <strong>{status.user.name}</strong><br /><span className="muted">{status.user.email}</span></p>{error && <Help><span role="alert">{error}</span></Help>}<Button disabled={busy} onClick={() => void onAuthenticated()}><LogIn />Open estate</Button><Button variant="secondary" disabled={busy} onClick={() => void switchAccount()}>Use another account</Button></div> : <form onSubmit={submit} className="stack horte-auth-fields">
        {status.setupRequired && <Field label="Your full name"><Input name="name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} required minLength={2} maxLength={100} disabled={busy} /></Field>}
        <Field label="Email address"><Input name="email" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} disabled={busy || changing || factor} autoCapitalize="none" spellCheck={false} /></Field>
        <Field label={changing?'Temporary HORTE password':'Password'} hint={status.setupRequired ? passwordHint : undefined}><Input name="password" type="password" autoComplete={status.setupRequired ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} required minLength={status.setupRequired ? 10 : undefined} maxLength={256} disabled={busy || changing || factor} /></Field>
        {status.setupRequired && <Field label="Confirm password"><Input name="confirmPassword" type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required minLength={10} maxLength={256} disabled={busy} /></Field>}
        {error && <div className="help-note" role="alert" style={{ color: '#963b2e', background: '#fff5f0' }}><AlertCircle size={17} style={{ display: 'inline', verticalAlign: 'middle', marginRight: 6 }} />{error}</div>}
        {changing && <>
          <Field label="New personal password"><Input name="newPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={personal} onChange={e=>setPersonal(e.target.value)}/></Field>
          <Field label="Confirm personal password"><Input name="confirmPassword" type="password" required minLength={12} maxLength={128} autoComplete="new-password" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></Field>
        </>}
        {factor && <Field label="Authenticator code"><Input required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)}/></Field>}
        <Button type="submit" disabled={busy} className="horte-auth-submit">{busy ? <LoaderCircle className="spin" /> : <LogIn />}{busy ? 'Please wait…' : changing ? 'Save personal password' : status.setupRequired ? 'Create owner & open estate' : 'Sign in securely'}</Button>
        {changing || factor ? <button type="button" className="link-button" disabled={busy} onClick={()=>{setChanging(false);setFactor(false);setCode('');setPersonal('');setConfirmation('');setError('');setNotice('');setPassword('');}}>Back to sign in</button> : status.online && <Link className="link-button" href="/account">Director password recovery</Link>}
        <p className="horte-auth-hint">{status.setupRequired ? 'Keep this password somewhere safe. It is used only for this HORTE installation.' : 'Need help signing in? Ask your estate director to reset your password in Estate settings.'}</p>
      </form>}
      <div className="horte-auth-form-bottom"><ShieldCheck size={16} /><span>{status.online ? 'Private online access' : 'Private local access'} · Uganda (EAT)</span></div>
    </section>
    <div className="horte-auth-landscape" aria-hidden="true">
      <span>Uganda</span>
      <p>Hippos of the River<br/>Tea Estate</p>
      <div>Tea <i/> Coffee <i/> Hass avocado</div>
    </div>
  </div>;
}

export function LocalAccountsPanel({ members, currentEmail, notify, disabled, onSaved }: { members: Member[]; currentEmail: string; notify: PageProps['notify']; disabled?: boolean; onSaved?: () => Promise<void> }) {
  const [accounts, setAccounts] = useState<LocalAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<LocalAccount | null>(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [formError, setFormError] = useState('');
  const membershipKey = members.map(member => `${member.email}:${member.active}:${member.name}:${member.roles.join(',')}`).join('|');

  async function loadAccounts(signal?: AbortSignal) {
    setLoading(true); setError('');
    try {
      const response = await fetch('/api/auth/accounts', { cache: 'no-store', signal });
      const data = await readResponse<{ accounts: LocalAccount[] }>(response);
      if (!response.ok || !Array.isArray(data.accounts)) throw new Error(data.error || 'Local accounts could not be loaded.');
      setAccounts(data.accounts);
    } catch (cause) { if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'The HORTE server could not be reached.'); }
    finally { if (!signal?.aborted) setLoading(false); }
  }

  useEffect(() => {
    const controller = new AbortController(); void loadAccounts(controller.signal);
    return () => controller.abort();
  }, [membershipKey]);

  function edit(account: LocalAccount) { setSelected(account); setPassword(''); setConfirmation(''); setFormError(''); }
  function close() { if (!saving) { setSelected(null); setPassword(''); setConfirmation(''); setFormError(''); } }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!selected || saving || disabled) return;
    if (password.length < 10 || password.length > 256) { setFormError(passwordHint); return; }
    if (password !== confirmation) { setFormError('The passwords do not match. Enter them again.'); return; }
    setSaving(true); setFormError('');
    try {
      const response = await fetch('/api/auth/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: selected.email, password }) });
      const data = await readResponse<ApiResult>(response);
      if (!response.ok || !data.ok) throw new Error(data.error || 'The password could not be saved.');
      const ownAccount = selected.email.toLowerCase() === currentEmail.toLowerCase();
      setSelected(null); setPassword(''); setConfirmation('');
      notify(ownAccount ? 'Your password was updated. Sign in with the new password.' : `Local sign-in ${selected.hasLogin ? 'updated' : 'created'} for ${selected.name}.`);
      if (onSaved) await onSaved();
      if (!ownAccount) await loadAccounts();
    } catch (cause) { setFormError(cause instanceof Error ? cause.message : 'The HORTE server could not be reached.'); }
    finally { setSaving(false); }
  }

  return <><Panel><div className="panel-header"><div><h2>Local sign-in passwords</h2><p>Create or reset credentials for active estate accounts.</p></div><KeyRound size={21} /></div>
    <div style={{ padding: '0 22px 18px' }}><p style={{ fontSize: 14, color: '#65765c' }}>First assign an account’s name, email and roles above. Then create its local password here. This creates access to this HORTE installation; it does not send an email or invitation. Worker and attendance records remain separate.</p></div>
    {loading ? <div style={{ padding: '6px 22px 24px', display: 'flex', gap: 9, alignItems: 'center' }}><LoaderCircle className="spin" size={18} />Loading local accounts…</div> : error ? <div style={{ padding: '0 22px 22px' }}><p role="alert" style={{ marginBottom: 14 }}>{error}</p><Button variant="secondary" onClick={() => void loadAccounts()}><RefreshCw />Retry accounts</Button></div> : accounts.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Active account</th><th>Local sign-in</th><th><span className="sr-only">Password action</span></th></tr></thead><tbody>{accounts.map(account => <tr key={account.email}><td><strong>{account.name}</strong><small>{account.email}</small></td><td><Badge tone={account.hasLogin ? 'green' : 'amber'}>{account.hasLogin ? 'Password set' : 'Needs password'}</Badge></td><td><Button variant="ghost" disabled={disabled || saving} onClick={() => edit(account)}><KeyRound size={16} />{account.hasLogin ? 'Reset password' : 'Create sign-in'}</Button></td></tr>)}</tbody></table></div> : <Empty title="Assign an active account first" description="Add the staff member’s email and roles in Account access, then create their local sign-in password here." />}
  </Panel><Modal open={!!selected} onClose={close} title={selected?.hasLogin ? 'Reset local password' : 'Create local sign-in'} description="This password is used only for this HORTE installation."><form className="stack" onSubmit={save}><Help><strong>{selected?.name}</strong><br />{selected?.email}</Help><Field label="New password *" hint={passwordHint}><Input name="newPassword" type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required minLength={10} maxLength={256} disabled={saving || disabled} /></Field><Field label="Confirm new password *"><Input name="confirmPassword" type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required minLength={10} maxLength={256} disabled={saving || disabled} /></Field>{selected?.hasLogin && <Help>The new password replaces the previous one and signs this account out on all devices.{selected.email.toLowerCase() === currentEmail.toLowerCase() ? ' This includes your current session. Sign in again with the new password.' : ' Share the password with the account holder directly.'}</Help>}{formError && <div role="alert" className="help-note" style={{ color: '#963b2e', background: '#fff5f0' }}>{formError}</div>}<div className="form-actions"><Button type="button" variant="secondary" onClick={close} disabled={saving}>Cancel</Button><Button type="submit" disabled={saving || disabled}>{saving && <LoaderCircle className="spin" />}{saving ? 'Saving password…' : selected?.hasLogin ? 'Reset password' : 'Create local sign-in'}</Button></div></form></Modal></>;
}
