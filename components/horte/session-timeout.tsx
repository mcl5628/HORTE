'use client';

import { useEffect, useState, type RefObject } from 'react';
import { Clock3 } from 'lucide-react';
import { IDLE_MS, IDLE_WARNING_MS } from '@/lib/session-timeout';

export type IdleSession = { id: string; deadline: number };
export type ActivityControl = { stop: () => number };

export function readIdleSession(response: Response): IdleSession | null {
  const id = response.headers.get('X-Horte-Session');
  const remaining = Number(response.headers.get('X-Horte-Remaining-Ms'));
  return id && remaining > 0 ? { id, deadline: Date.now() + Math.min(remaining, IDLE_MS) } : null;
}

// Only share the deadline. Credentials stay in the HttpOnly cookie.
const storageKey = (id: string) => 'horte:idle:' + id;
export function clearSharedDeadline(id: string) {
  try { localStorage.removeItem(storageKey(id)); } catch { /* Storage may be disabled. */ }
}

export function SessionTimeout({ session, onExpire, control }: {
  session: IdleSession; onExpire: () => void; control: RefObject<ActivityControl | null>;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const key = storageKey(session.id);
    let deadline = session.deadline;
    let lastInput = 0, lastSent = 0;
    let timer: number, pending: number | undefined;
    let stopped = false, sending = false;
    const controller = new AbortController();
    const signal = controller.signal;
    const post = (action: 'activity' | 'logout') => fetch('/api/auth', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, session: session.id, elapsed: Date.now() - lastInput }),
      ...(action === 'activity' ? { signal, keepalive: document.hidden } : { keepalive: true }),
    });
    // Manual sign-out must stop both timers before starting its request.
    // Preserve the confirmed deadline in case the request fails.
    function stop() {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(pending);
      controller.abort();
      control.current = null;
      return deadline;
    }
    function expire(notifyServer: boolean) {
      if (stopped) return;
      stop();
      clearSharedDeadline(session.id);
      // Close the workspace immediately, even offline or while a save is in flight.
      onExpire();
      if (notifyServer) void post('logout').catch(() => {});
    }
    function check() {
      if (stopped) return;
      window.clearTimeout(timer);
      const now = Date.now();
      if (now >= deadline) {
        // A suspended tab can wake before receiving the other tab's storage event.
        try {
          const shared = Number(localStorage.getItem(key));
          if (shared > deadline && shared <= now + IDLE_MS) deadline = shared;
        } catch { /* Fall back to this tab's confirmed deadline. */ }
      }
      const left = deadline - now;
      if (left <= 0) return expire(true);
      const warning = left <= IDLE_WARNING_MS;
      setSeconds(warning ? Math.ceil(left / 1000) : 0);
      timer = window.setTimeout(check, warning ? Math.min(left, 1000) : left - IDLE_WARNING_MS);
    }
    function publish() {
      try { localStorage.setItem(key, String(deadline)); } catch { /* This tab still times out. */ }
    }
    function schedule() {
      if (stopped || sending || pending !== undefined || lastInput <= lastSent) return;
      // Batch continuous mouse and keyboard input. Send immediately near expiry.
      const delay = Math.max(lastSent + 5000, Math.min(lastSent + 30_000, deadline - IDLE_WARNING_MS)) - Date.now();
      pending = window.setTimeout(renew, Math.max(0, delay));
    }
    async function renew() {
      pending = undefined;
      if (stopped || Date.now() >= deadline) return check();
      sending = true;
      lastSent = Date.now();
      const requestedUntil = lastInput + IDLE_MS;
      try {
        const response = await post('activity');
        if (stopped) return;
        if (response.status === 401 || response.status === 403) return expire(false);
        const next = response.ok && readIdleSession(response);
        if (next && next.id === session.id) {
          deadline = Math.max(deadline, Math.min(requestedUntil, next.deadline));
          publish();
          check();
        }
      } catch { /* Keep the last confirmed deadline during a connection failure. */ }
      finally { sending = false; schedule(); }
    }
    function activity(event: Event) {
      if (!event.isTrusted || document.hidden || stopped) return;
      const now = Date.now();
      if (now >= deadline) check();
      if (stopped) return;
      lastInput = now;
      schedule();
    }
    function sync(event: StorageEvent) {
      if (event.key !== key || stopped) return;
      if (event.newValue === null) return expire(false);
      const next = Number(event.newValue);
      if (next > deadline && next <= Date.now() + IDLE_MS) { deadline = next; check(); }
    }
    function visibilityChanged() {
      check();
      // Flush input already made before switching tabs. Hiding isn't itself activity.
      if (document.hidden && !stopped && pending !== undefined && !sending) {
        window.clearTimeout(pending);
        void renew();
      }
    }
    for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'touchmove', 'input', 'click']) {
      window.addEventListener(name, activity, { passive:true, capture:true, signal });
    }
    window.addEventListener('storage', sync, {signal});
    window.addEventListener('focus', check, {signal});
    window.addEventListener('pageshow', check, {signal});
    document.addEventListener('visibilitychange', visibilityChanged, {signal});
    control.current = { stop };
    publish();
    check();
    return () => { stop(); };
  }, [session, onExpire, control]);

  if (!seconds) return null;
  return <aside className="idle-warning" aria-label="Session timeout">
    <Clock3 size={20} aria-hidden="true"/>
    <div><strong role="status">You’re about to be signed out</strong>
      <p>Session ends in {seconds} seconds. Save any unfinished work.</p></div>
    <button className="btn btn-primary" type="button">Stay signed in</button>
  </aside>;
}
