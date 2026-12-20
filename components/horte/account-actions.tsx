'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleHelp, CloudCheck, LogOut, RefreshCw, WifiOff } from 'lucide-react';
import type { Actor } from '@/lib/types';
import type { AttentionTarget } from '@/lib/attention';
import { AttentionCenter, type SidebarAttentionSummary } from './attention';
import { PremiumWatch } from './premium-watch';
import { IconButton } from './ui';

interface Props {
  actor: Actor;
  mobile: boolean;
  busy: boolean;
  loading: boolean;
  error: string;
  connected: boolean;
  unread: boolean;
  onRefresh: () => void;
  onLogout: () => void;
  onHelp: () => void;
  onNavigate: (view: string, target?: AttentionTarget) => void;
  onSidebarChange: (summary: SidebarAttentionSummary) => void;
}

export function AccountActions({ actor, mobile, busy, loading, error, connected, unread,
  onRefresh, onLogout, onHelp, onNavigate, onSidebarChange }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const initials = actor.name.trim().split(/\s+/).slice(0,2).map(x => x[0]).join('').toUpperCase();
  const status = busy ? 'Saving…' : !connected ? 'Server unavailable' : actor.online ? 'Online estate' : 'Local estate';
  const account = <div className="account-pill">
    <div className="avatar">{initials}</div>
    <div className="account-text">
      <div className="account-name">{actor.name}</div>
      <div className="account-role">{actor.roles.map(r => r[0].toUpperCase() + r.slice(1)).join(' · ')}</div>
    </div>
  </div>;
  const dismiss = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);
  useEffect(() => { setOpen(false); }, [mobile, actor.id]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, dismiss]);

  const mobileMenu = mobile ? dismiss : undefined;
  const clock = <div className="topbar-clock-slot" data-horte-clock-slot="2026-12-15">
    <PremiumWatch identity={actor.id} mobileMenu={mobileMenu}/>
  </div>;
  const help = <IconButton aria-label="How HORTE works" onClick={() => { mobileMenu?.(); onHelp(); }}>
    <CircleHelp/>{mobile && 'How HORTE works'}
  </IconButton>;
  return <div className={mobile ? 'mobile-profile' : 'desktop-profile'} ref={root}>
    {mobile && <button className="profile-trigger" type="button" ref={trigger}
      aria-label={`Profile menu, ${actor.name}${unread ? ', new notifications' : ''}`}
      aria-expanded={open} aria-controls="profile-actions" onClick={() => setOpen(value => !value)}>
      <span className="avatar">{initials}</span>
      {unread && <span className="profile-dot" aria-hidden="true"/>}
    </button>}
    {/* Keep the watch, alert polling and floating reminders mounted when the menu closes. */}
    <div className={`topbar-actions${mobile && open ? ' profile-open' : ''}`} id="profile-actions">
      {mobile && account}
      <div className="connection-status" style={{color:connected?'#557b60':'#a56b4b'}}>
        {connected ? <CloudCheck size={16}/> : <WifiOff size={16}/>}<span>{status}</span>
      </div>
      {!mobile && clock}
      {!loading && !error && <AttentionCenter actor={actor} busy={busy} onNavigate={onNavigate}
        onSidebarChange={onSidebarChange} mobileMenu={mobileMenu}/>}
      {mobile && clock}
      <IconButton disabled={busy || loading} aria-label="Refresh records" onClick={() => { mobileMenu?.(); onRefresh(); }}>
        <RefreshCw/>{mobile && 'Refresh records'}
      </IconButton>
      {mobile && help}
      <IconButton disabled={busy || loading} aria-label="Sign out" title="Sign out" onClick={() => { mobileMenu?.(); onLogout(); }}>
        <LogOut/>{mobile && 'Sign out'}
      </IconButton>
      {!mobile && help}
      {!mobile && account}
    </div>
  </div>;
}
