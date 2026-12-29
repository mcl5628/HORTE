'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Bell, CheckCircle2, Clock3, History, RefreshCw, WifiOff, X } from 'lucide-react';
import type { Actor } from '@/lib/types';
import { attentionAccountScope, attentionCountdown, attentionFeatureCounts, attentionVisible, floatingAttention, notificationState, type AttentionSection, type AttentionFeatureCounts, type AttentionItem, type AttentionTarget } from '@/lib/attention';
import { DRAFT_KIND_LABELS, type DraftItem } from '@/lib/drafts';
import { currentWorkWeek } from '@/lib/work-weeks';
import { prettyDate } from '@/lib/format';
import { Badge, Button, Modal } from './ui';

interface AttentionProps {
  actor: Actor;
  busy: boolean;
  onNavigate: (view: string, target?: AttentionTarget) => void;
  onSidebarChange?: (summary: SidebarAttentionSummary) => void;
  mobileMenu?: () => void;
}
export interface SidebarAttentionSummary extends AttentionFeatureCounts { scope: string; stale: boolean; unread: boolean; }
interface Packet { scope: string; items: AttentionItem[]; drafts: DraftItem[]; approvedBalances: AttentionItem[]; offset: number; checkedAt: number; }
type Snoozes = Record<string, number>;

function loadNumbers(key: string): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])));
  } catch { return {}; }
}
function dueLabel(value: string) {
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value))} Uganda time`;
}

/** The alert feed has its own state. Background reads must never overwrite an open form or its revision. */
export function AttentionCenter({ actor, busy, onNavigate, onSidebarChange, mobileMenu }: AttentionProps) {
  const allowed = actor.roles.includes('director') || actor.roles.includes('clerk') || actor.roles.includes('manager');
  const scope = attentionAccountScope(actor);
  const storageKey = `horte-attention-snooze-v1:${scope}`;
  const seenKey = `horte-attention-seen-v1:${scope}`;
  const [packet, setPacket] = useState<Packet | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<AttentionSection>('current');
  const [read, setRead] = useState<{ scope: string; values: Record<string, number> }>({ scope: '', values: {} });
  const lastClockWeek = useRef<{ scope: string; week: string } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const [snoozes, setSnoozes] = useState<{ scope: string; values: Snoozes }>({ scope: '', values: {} });
  const bellRef = useRef<HTMLButtonElement>(null);
  const publishedSidebar = useRef('');

  useEffect(() => {
    setSnoozes({ scope, values: loadNumbers(storageKey) });
    setRead({ scope, values: loadNumbers(seenKey) });
    setOpen(false); setSection('current');
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey) setSnoozes({ scope, values: loadNumbers(storageKey) });
      if (event.key === seenKey) setRead({ scope, values: loadNumbers(seenKey) });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [scope, storageKey, seenKey]);

  useEffect(() => {
    if (!allowed) return;
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [allowed]);

  useEffect(() => {
    if (!allowed) { setPacket(null); setError(''); return; }
    let stopped = false, running = false;
    let controller: AbortController | undefined;
    async function read() {
      if (stopped || running) return;
      running = true; setChecking(true);
      controller = new AbortController();
      const requestController = controller;
      const timeout = window.setTimeout(() => requestController.abort(), 12000);
      try {
        const response = await fetch('/api/attention', { cache: 'no-store', credentials: 'same-origin', signal: requestController.signal });
        const data = await response.json();
        if (stopped) return;
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) setPacket(null);
          throw new Error(response.status === 401 ? 'Sign in again to refresh attention alerts.' : 'Attention alerts could not refresh.');
        }
        if (data.actorId !== actor.id) { setPacket(null); throw new Error('The signed-in account changed. Refresh HORTE to load that account’s workspace.'); }
        if (!Array.isArray(data.items) || !Array.isArray(data.drafts) || !Array.isArray(data.approvedBalances) || !Number.isFinite(new Date(data.serverNow).getTime())) throw new Error('Attention alerts could not refresh.');
        if (!stopped) {
          const received = Date.now();
          setPacket({ scope, items: data.items, drafts: data.drafts, approvedBalances: data.approvedBalances, offset: new Date(data.serverNow).getTime() - received, checkedAt: received });
          setTick(received); setError('');
        }
      } catch (cause) {
        if (!stopped) setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : 'Attention alerts could not refresh.');
      } finally {
        window.clearTimeout(timeout); running = false;
        if (!stopped) setChecking(false);
      }
    }
    void read();
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void read(); }, 30000);
    const onFocus = () => { if (document.visibilityState === 'visible') void read(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { stopped = true; controller?.abort(); window.clearInterval(poll); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [allowed, scope, actor, refresh]);

  const current = packet?.scope === scope ? packet : null;
  // Refresh at the estate deadline so follow-up work appears without waiting for the next poll.
  useEffect(() => {
    if (!allowed || !current) return;
    const serverNow = current.checkedAt + current.offset;
    const deadlines = current.items
      .filter(item => item.dueAt && item.dueAt === item.expiresAt)
      .map(item => Date.parse(item.dueAt!))
      .filter(deadline => deadline > serverNow);
    if (!deadlines.length) return;
    const delay = Math.min(...deadlines) - (Date.now() + current.offset);
    const timer = window.setTimeout(() => {
      setTick(Date.now());
      setRefresh(value => value + 1);
    }, Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [allowed, current]);
  const now = tick + (current?.offset || 0);
  const visible = useMemo(() => (current?.items || []).filter(item => attentionVisible(item, now)), [current, now]);
  const drafts = current?.drafts || [];
  const approvedBalances = current?.approvedBalances || [];
  const approvedCount = approvedBalances.reduce((total, item) => total + item.count, 0);
  const activeWeek = currentWorkWeek(new Date(now));
  useEffect(() => {
    if (lastClockWeek.current?.scope === scope && lastClockWeek.current.week !== activeWeek) setRefresh(value => value + 1);
    lastClockWeek.current = { scope, week: activeWeek };
  }, [scope, activeWeek]);
  const count = visible.reduce((total, item) => total + item.count, 0);
  const warning = !error && current && snoozes.scope === scope ? floatingAttention(visible, now, snoozes.values) : undefined;
  const { seen, unread } = notificationState({ current: visible, drafts, balances: approvedBalances },
    read.scope === scope ? read.values : {}, open ? section : undefined);
  const hasUnread = unread.size > 0;
  useEffect(() => {
    if (!current || error || read.scope !== scope) return;
    const saved = JSON.stringify(seen);
    if (saved === JSON.stringify(read.values)) return;
    setRead({ scope, values: seen });
    try { localStorage.setItem(seenKey, saved); } catch { /* Keep read state for this session. */ }
  }, [current, error, read, scope, seen, seenKey]);

  useEffect(() => {
    if (!onSidebarChange) return;
    const summary: SidebarAttentionSummary = {
      scope, ...attentionFeatureCounts(current?.items || [], current?.drafts.length || 0, current?.approvedBalances || [], now), stale: !!error, unread: hasUnread,
    };
    const signature = JSON.stringify(summary);
    // Countdowns tick every second. Publish only changed badge values so an
    // unchanged timer never rerenders the workspace or disturbs an open form.
    if (publishedSidebar.current !== signature) {
      publishedSidebar.current = signature;
      onSidebarChange(summary);
    }
  }, [scope, current, now, error, hasUnread, onSidebarChange]);


  function close() { setOpen(false); window.requestAnimationFrame(() => mobileMenu ? mobileMenu() : bellRef.current?.focus()); }
  function showNotifications() {
    mobileMenu?.();
    setSection(unread.values().next().value ?? 'current');
    setOpen(true);
  }
  function visit(item: { view: string; target?: AttentionTarget }) { if (busy) return; setOpen(false); onNavigate(item.view, item.target); }
  function hideWarning(item: AttentionItem, minutes?: number) {
    const until = minutes ? now + minutes * 60000 : item.expiresAt ? new Date(item.expiresAt).getTime() : now + 86400000;
    setSnoozes(previous => {
      const values = Object.fromEntries(Object.entries(previous.scope === scope ? previous.values : {}).filter(([, value]) => value > now));
      values[item.id] = until;
      try { localStorage.setItem(storageKey, JSON.stringify(values)); } catch { /* Memory-only snoozing still works when browser storage is unavailable. */ }
      return { scope, values };
    });
  }

  if (!allowed) return null;
  return <div className="attention-center">
    <button ref={bellRef} type="button" className={`icon-button attention-bell ${error ? 'attention-stale' : ''}`} aria-label={`${mobileMenu ? 'Notifications' : 'Attention'}: ${hasUnread ? 'New notifications, ' : ''}${count} this-week ${count === 1 ? 'item' : 'items'}, ${drafts.length} earlier drafts, ${approvedCount} earlier approved balances${error ? ', refresh unavailable' : ''}`} aria-haspopup="dialog" aria-expanded={open} title={error ? 'Attention alerts need refresh' : 'Open current work and earlier drafts'} onClick={showNotifications}>
      <Bell size={18}/>{mobileMenu && <>Notifications{hasUnread && <span className="profile-dot" aria-hidden="true"/>}</>}{count > 0 && <span className="attention-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}{(drafts.length > 0 || approvedCount > 0) && <span className="attention-earlier-dot" aria-hidden="true"/>}{error && <span className="attention-offline-dot" aria-hidden="true"/>}
    </button>
    <Modal open={open} onClose={close} title="Needs your attention" description="Current-week work, earlier drafts and approved balances stay separate.">
      <div className="attention-summary"><span><strong>{count}</strong> this-week {count === 1 ? 'item' : 'items'} <small>Week of {prettyDate(activeWeek)}</small></span><Button variant="ghost" disabled={checking} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={15} className={checking ? 'spin' : ''}/>Refresh</Button></div>
      <div className="attention-sections" role="tablist" aria-label="Attention periods">{([
        ['current', 'This week', count], ['drafts', 'Earlier drafts', drafts.length], ['balances', 'Approved balances', approvedCount],
      ] as const).map(([value, label, total]) => <button key={value} type="button" role="tab" id={`attention-tab-${value}`} aria-selected={section === value} aria-controls={`attention-panel-${value}`} aria-label={unread.has(value) ? `${label}, ${total}, new notifications` : undefined} className={section === value ? 'active' : ''} onClick={() => setSection(value)}>{label}{unread.has(value) && <i className="profile-dot" aria-hidden="true"/>}<span>{total}</span></button>)}</div>
      {error && <div className="attention-refresh-error" role="status"><WifiOff size={17}/><span>{error} Previously shown items may be out of date.</span></div>}
      {!current && !error ? <p className="muted">Checking your estate’s attention list…</p> : section === 'drafts' ? <div role="tabpanel" id="attention-panel-drafts" aria-labelledby="attention-tab-drafts">
        <p className="attention-period-note">Previous-week work remains in its original week. It does not add to the current-week badge or countdown warnings.</p>
        <div className="attention-drafts-link"><Button variant="secondary" disabled={busy} onClick={() => visit({ view: 'drafts' })}>Open drafts<ArrowUpRight size={15}/></Button></div>
        {drafts.length ? <div className="attention-list">{drafts.slice(0, 12).map(item => <article key={item.id} className="attention-item attention-draft">
          <div className="attention-item-top"><strong>{item.title}</strong><Badge>{DRAFT_KIND_LABELS[item.kind]}</Badge></div>
          <small className="attention-original-week">Week of {prettyDate(item.weekStart)} · {item.status}</small><p>{item.detail}</p>
          <button type="button" className="attention-action" disabled={busy} onClick={() => visit(item)}>Open original record<ArrowUpRight size={14}/></button>
        </article>)}</div> : <div className="attention-clear"><CheckCircle2 size={30}/><h3>No earlier drafts</h3><p>{error ? 'Refresh after reconnecting to confirm the latest records.' : 'No unfinished previous-week records are available for your role.'}</p></div>}
        {drafts.length > 12 && <p className="attention-footnote">Showing 12 of {drafts.length} drafts. Open Drafts for the complete list and week filters.</p>}
      </div> : <div role="tabpanel" id={`attention-panel-${section}`} aria-labelledby={`attention-tab-${section}`}>
        {section === 'balances' && <p className="attention-period-note">Earlier wages and supplier payments stay with their original records. Confirm whether a payment was made before paying again.</p>}
        {(section === 'current' ? visible : approvedBalances).length ? <div className="attention-list">{(section === 'current' ? visible : approvedBalances).map(item => <article key={item.id} className={`attention-item attention-${item.severity}`}>
          <div className="attention-item-top"><strong>{item.title}</strong><Badge tone={item.severity === 'urgent' ? 'red' : item.severity === 'warning' ? 'amber' : 'neutral'}>{item.count}</Badge></div>
          <p>{item.detail}</p>
          {item.dueAt && <div className="attention-deadline"><Clock3 size={14}/><span><span aria-live="off">{attentionCountdown(item.dueAt, now)}</span><small>{dueLabel(item.dueAt)}</small></span></div>}
          <button type="button" className="attention-action" disabled={busy} onClick={() => visit(item)}>{item.actionLabel}<ArrowUpRight size={14}/></button>
        </article>)}</div> : <div className="attention-clear"><CheckCircle2 size={32}/><h3>{error ? 'Alerts are unavailable' : section === 'current' ? 'Current week is clear' : 'No earlier approved balances'}</h3><p>{error ? 'Reconnect to HORTE and refresh this list.' : section === 'current' ? 'Previous-week unfinished records are kept in Earlier drafts.' : 'No outstanding balances from earlier weeks require your attention.'}</p></div>}
      </div>}
      <p className="attention-footnote">Refreshes every 30 seconds while HORTE is open. Countdown times use the server’s Uganda-time clock. Earlier drafts never trigger floating warnings. Snoozing does not complete work.</p>
    </Modal>
    {warning && !open && <aside className={`attention-floating attention-${warning.severity}`} aria-label="Deadline reminder">
      <div className="attention-floating-top"><AlertTriangle size={18}/><span>{new Date(warning.dueAt!).getTime() <= now ? 'Deadline passed' : 'Upcoming deadline'}</span><button type="button" aria-label="Dismiss this floating warning" title="Dismiss warning; keep it in the attention list" onClick={() => hideWarning(warning)}><X size={17}/></button></div>
      <strong>{warning.title}</strong>
      <div className="attention-floating-time" aria-live="off"><Clock3 size={16}/>{attentionCountdown(warning.dueAt!, now)}</div>
      <small>{dueLabel(warning.dueAt!)}</small>
      <div className="attention-floating-actions"><button type="button" disabled={busy} onClick={() => visit(warning)}>{warning.actionLabel}<ArrowUpRight size={14}/></button><button type="button" onClick={() => hideWarning(warning, 10)}>Snooze 10 min</button></div>
    </aside>}
    <span className="sr-only" role="status" aria-live="polite">{warning && !open ? `${warning.title}. Open notifications for the deadline and details.` : ''}</span>
  </div>;
}


/** The same badges are used in the desktop sidebar and the mobile navigation drawer. */
export function SidebarAttentionBadge({ summary, view }: { summary: SidebarAttentionSummary | null; view: string }) {
  const count = summary?.counts[view] || 0;
  const balances = summary?.approvedBalances[view] || 0;
  if (!count && !balances) return null;
  const stale = summary?.stale ? ' · Last known count; refresh unavailable' : '';
  const currentLabel = `${count} ${view === 'drafts' ? 'previous-week drafts' : 'current-week attention items'}${stale}`;
  const balanceLabel = `${balances} earlier approved unpaid ${view === 'expenses' ? 'supplier' : 'wage'} ${balances === 1 ? 'balance' : 'balances'}${stale}`;
  const display = (value: number) => value > 99 ? '99+' : value;
  return <span className={`nav-attention-indicators${summary?.stale ? ' nav-attention-stale' : ''}`}>
    {count > 0 && <span className="nav-attention-badge" title={currentLabel}><span aria-hidden="true">{display(count)}</span><span className="sr-only">, {currentLabel}</span></span>}
    {balances > 0 && <span className="nav-attention-badge nav-attention-balance" title={balanceLabel}><History aria-hidden="true"/><span aria-hidden="true">{display(balances)}</span><span className="sr-only">, {balanceLabel}</span></span>}
  </span>;
}
