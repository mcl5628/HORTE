'use client';
import { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes, SelectHTMLAttributes } from 'react';
import { X, Search, LoaderCircle, Plus, ChevronDown } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
export function Button({ children, variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }) { return <button className={`btn btn-${variant} ${className}`} {...props}>{children}</button>; }
export function IconButton({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) { return <button className={`icon-button ${className}`} {...props}>{children}</button>; }
export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) { return <section className={`panel ${className}`}>{children}</section>; }
export function DisclosurePanel({title, badge, controls, children, collapsible = true}: {
  title: string; badge?: ReactNode; controls?: ReactNode; children: ReactNode; collapsible?: boolean;
}) {
  if (!collapsible) return <Panel>
    <div className={controls ? 'toolbar' : 'panel-header'}><h2>{title}</h2>{controls}</div>
    {children}
  </Panel>;
  return <details className="panel disclosure-panel">
    <summary><h2><span>{title}</span>{badge}<ChevronDown size={18} aria-hidden="true"/></h2></summary>
    {controls && <div className="toolbar">{controls}</div>}
    {children}
  </details>;
}
export function PageHeading({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: string; children?: ReactNode }) { return <div className="page-heading"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div><div className="heading-actions">{children}</div></div>; }
export function Field({ label, children, hint, className = '' }: { label: string; children: ReactNode; hint?: string; className?: string }) { return <label className={`field ${className}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
export function Input(props: InputHTMLAttributes<HTMLInputElement>) { return <input className="input" {...props} />; }
export function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) { return <select className="input select" {...props}>{children}</select>; }
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'green' | 'amber' | 'red' | 'blue' | 'neutral' }) { return <span className={`badge badge-${tone}`}>{children}</span>; }
export function Empty({ title, description, children }: { title: string; description: string; children?: ReactNode }) { return <div className="empty-state"><div className="empty-mark"><Plus size={23} /></div><h3>{title}</h3><p>{description}</p>{children}</div>; }
export function Modal({ open, onClose, title, description, children, wide = false }: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; wide?: boolean }) { return <Dialog open={open} onOpenChange={value => { if (!value) onClose(); }}><DialogContent className={`horte-modal ${wide ? 'wide' : ''}`}><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description || 'Complete the details below. Required fields are marked.'}</DialogDescription></DialogHeader><div className="modal-content">{children}</div></DialogContent></Dialog>; }
export function SearchInput({ value, onChange, placeholder = 'Search by name or worker ID' }: { value: string; onChange: (value: string) => void; placeholder?: string }) { return <div className="search-field"><Search size={17} /><input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} /></div>; }
export function Stat({ label, value, note, icon, tone = '' }: { label: string; value: ReactNode; note?: ReactNode; icon?: ReactNode; tone?: string }) { return <div className={`stat-card ${tone}`}><div className="stat-top"><span>{label}</span>{icon}</div><div className="stat-value">{value}</div>{note && <div className="stat-note">{note}</div>}</div>; }
export function Submit({ busy, children = 'Save record' }: { busy: boolean; children?: ReactNode }) { return <Button type="submit" disabled={busy}>{busy ? <LoaderCircle size={17} className="spin" /> : null}{busy ? 'Saving…' : children}</Button>; }
export function Help({ children, tone = '' }: { children: ReactNode; tone?: string }) { return <div className={`help-note ${tone}`}>{children}</div>; }
