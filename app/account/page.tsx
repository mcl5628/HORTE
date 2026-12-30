'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Field, Help, Input, Panel, Submit } from '@/components/horte/ui';

type Ticket = { type:'invite'|'recovery'; tokenHash:string };
type Mode = 'loading' | 'online' | 'local' | 'setup' | 'unavailable';
export default function AccountPage() {
  const [ticket,setTicket] = useState<Ticket | null>(null);
  const [mode,setMode] = useState<Mode>('loading');
  const [attempt,setAttempt] = useState(0);
  const [formKey,setFormKey] = useState(0);
  const submission = useRef<AbortController | null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  useEffect(()=>{
    function readLink() {
      if (!location.hash) return;
      const params = new URLSearchParams(location.hash.slice(1));
      history.replaceState(history.state,'',location.pathname);
      const type = params.has('invite') ? 'invite' : 'recovery';
      const tokenHash = params.get(type);
      const valid = tokenHash && /^[a-zA-Z0-9_-]{24,256}$/.test(tokenHash) &&
        params.getAll(type).length === 1 && !(params.has('invite') && params.has('recovery'));
      // A second email can open in this tab while an earlier form is still pending.
      submission.current?.abort();
      submission.current = null;
      setBusy(false);
      setMessage('');
      setError(valid ? '' : 'Invalid link. Request another email.');
      setTicket(valid ? {type,tokenHash} : null);
      setFormKey(key => key + 1);
    }
    readLink();
    window.addEventListener('hashchange',readLink);
    return () => {
      window.removeEventListener('hashchange',readLink);
      submission.current?.abort();
    };
  },[]);
  useEffect(()=>{
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setMode('unavailable');
    },15000);
    fetch('/api/auth',{cache:'no-store',signal:controller.signal}).then(async response => {
      if (!response.ok) throw new Error();
      const status = await response.json();
      if (controller.signal.aborted) return;
      if (status.activationPending || typeof status.setupRequired !== 'boolean') setMode('unavailable');
      else if (status.online === true) setMode('online');
      else setMode(status.setupRequired ? 'setup' : 'local');
    }).catch(() => {
      if (!controller.signal.aborted) setMode('unavailable');
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  },[attempt]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode !== 'online' || busy || submission.current) return;
    const fields = new FormData(event.currentTarget);
    if (ticket && fields.get('password') !== fields.get('confirm')) return setError('Passwords must match.');
    const data = ticket ? {action:'finishPassword', ...ticket, password:fields.get('password')} :
      {action:'recover',email:fields.get('email')};
    const controller = new AbortController();
    submission.current = controller;
    setBusy(true);setError('');
    try {
      const response = await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal});
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !result.ok) throw Error(result.error || 'Please request a new email.');
      setMessage(ticket ? 'Password saved. Sign in with your email and new password.' :
        'If your account is eligible, check your inbox and spam folder for a password reset link.');
      setTicket(null);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Check your connection and try again.');
    } finally {
      if (submission.current === controller) { submission.current = null; setBusy(false); }
    }
  }
  return <main className="horte-login-page">
    <Panel className="settings-card stack">
      <Image src="/horte-logo.webp" unoptimized width={140} height={78} style={{margin:'0 auto'}} alt="HORTE"/>
      {mode === 'loading' && <p role="status">Checking account options…</p>}
      {mode === 'unavailable' && <>
        <Help tone="warning">Account options are temporarily unavailable. Check your connection and try again.</Help>
        <button type="button" className="btn btn-secondary" onClick={() => { setMode('loading'); setAttempt(n => n + 1); }}>Try again</button>
      </>}
      {(mode === 'local' || mode === 'setup') && <>
        <h1>Local sign-in</h1>
        <Help>{mode === 'setup' ? 'Return to sign in to create the first director account on this installation.' :
          'Ask the estate director to reset your local password in Estate settings. Email links work only on the online estate site.'}</Help>
      </>}
      {mode === 'online' && <>
        <h1>{message ? 'HORTE account' : ticket?.type === 'invite' ? 'Accept your invitation' : 'Director password recovery'}</h1>
        {!message && !ticket && <p>Managers and clerks should ask the director for a new temporary HORTE password.</p>}
        {message ? <Help>{message}</Help> : <form key={formKey} className="stack" onSubmit={submit}>
          {ticket ? <>
            <Field label="Create a personal password" hint="Use 10–256 characters."><Input type="password" autoComplete="new-password" minLength={10} maxLength={256} name="password" required/></Field>
            <Field label="Confirm password"><Input type="password" autoComplete="new-password" name="confirm" required/></Field>
          </> : <Field label="Director’s email"><Input type="email" required name="email" autoComplete="email"/></Field>}
          {error && <div role="alert">{error}</div>}
          <Submit busy={busy}>{ticket ? 'Save password' : 'Send reset link'}</Submit>
          {error && ticket && <button type="button" className="link-button" onClick={()=>{ setTicket(null);setError(''); }}>Request a fresh reset link</button>}
        </form>}
      </>}
      <Link href="/">Back to sign in</Link>
    </Panel>
  </main>;
}
