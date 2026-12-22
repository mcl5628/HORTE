'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useState, type FormEvent } from 'react';
import { Field, Help, Input, Panel, Submit } from '@/components/horte/ui';

type Ticket = { type:'invite'|'recovery'; tokenHash:string };
export default function AccountPage() {
  const [ticket,setTicket] = useState<Ticket | null>(null);
  const [ready,setReady] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  useEffect(()=>{
    const params = new URLSearchParams(location.hash.slice(1));
    const type = params.has('invite') ? 'invite' : 'recovery';
    const tokenHash = params.get(type);
    if (location.hash) {
      history.replaceState(null,'',location.pathname);
      if (tokenHash) setTicket({type,tokenHash});
      else setError('Invalid link. Request another email.');
    }
    setReady(true);
  },[]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    if (ticket && fields.get('password') !== fields.get('confirm')) return setError('Passwords must match.');
    const data = ticket ? {action:'finishPassword', ...ticket, password:fields.get('password')} :
      {action:'recover',email:fields.get('email')};
    setBusy(true);setError('');
    try {
      const response = await fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const result = await response.json();
      if (!response.ok) throw Error(result.error || 'Please request a new email.');
      setMessage(ticket ? 'Password saved. Sign in with your email and new password.' :
        'If your account is eligible, check your inbox and spam folder for a password reset link.');
      setTicket(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Check your connection and try again.'); }
    finally { setBusy(false); }
  }
  return <main className="horte-login-page">
    <Panel className="settings-card stack">
      <Image src="/horte-logo.webp" unoptimized width={140} height={78} style={{margin:'0 auto'}} alt="HORTE"/>
      {ready && <>
        <h1>{message ? 'HORTE account' : ticket?.type === 'invite' ? 'Accept your invitation' : 'Reset password'}</h1>
        {message ? <Help>{message}</Help> : <form className="stack" onSubmit={submit}>
          {ticket ? <>
            <Field label="Create a personal password" hint="Use 10–256 characters."><Input type="password" autoComplete="new-password" minLength={10} maxLength={256} name="password" required/></Field>
            <Field label="Confirm password"><Input type="password" autoComplete="new-password" name="confirm" required/></Field>
          </> : <Field label="Estate account email"><Input type="email" required name="email" autoComplete="email"/></Field>}
          {error && <div role="alert">{error}</div>}
          <Submit busy={busy}>{ticket ? 'Save password' : 'Send reset link'}</Submit>
          {error && ticket && <button type="button" className="link-button" onClick={()=>{ setTicket(null);setError(''); }}>Request a fresh reset link</button>}
        </form>}
      </>}
      <Link href="/">Back to sign in</Link>
    </Panel>
  </main>;
}
