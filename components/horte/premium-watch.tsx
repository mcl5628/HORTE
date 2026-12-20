'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock3, MoonStar, Sun, X } from 'lucide-react';
import {
  clockHandAngles, DEFAULT_WATCH_SETTINGS, estateClockTime, normalizeWatchSettings,
  type WatchSettings, type WatchTheme,
} from '@/lib/estate-clock';

const themes: { id: WatchTheme; label: string; description: string }[] = [
  { id: 'forest', label: 'Forest', description: 'Estate green' },
  { id: 'coffee', label: 'Coffee', description: 'Warm bronze' },
  { id: 'midnight', label: 'Midnight', description: 'Deep blue' },
  { id: 'pearl', label: 'Pearl', description: 'Light ivory' },
];
const ticks = Array.from({ length: 60 }, (_, index) => index);
const numerals = [12, 3, 6, 9];
function pointOnDial(degrees: number, distance: number) {
  const radians = degrees * Math.PI / 180;
  return { x: 140 + Math.sin(radians) * distance, y: 140 - Math.cos(radians) * distance };
}

function AnalogDial({ hour, minute, second, label }: { hour: number; minute: number; second: number; label: string }) {
  const angles = clockHandAngles(hour, minute, second);
  const hourStart = pointOnDial(angles.hour + 180, 13), hourEnd = pointOnDial(angles.hour, 67);
  const minuteStart = pointOnDial(angles.minute + 180, 17), minuteEnd = pointOnDial(angles.minute, 94);
  const secondStart = pointOnDial(angles.second + 180, 25), secondEnd = pointOnDial(angles.second, 106);
  return <svg className="horte-watch-dial" viewBox="0 0 280 280" role="img" aria-label={label}>
    <circle cx="140" cy="140" r="134" className="watch-dial-bezel" />
    <circle cx="140" cy="140" r="125" className="watch-dial-inner" />
    <circle cx="140" cy="140" r="116" className="watch-dial-track" />
    {ticks.map(index => {
      const major = index % 5 === 0;
      const start = pointOnDial(index * 6, major ? 105 : 112);
      const end = pointOnDial(index * 6, 118);
      return <line key={index} x1={start.x} y1={start.y} x2={end.x} y2={end.y} className={major ? 'watch-dial-tick major' : 'watch-dial-tick'} />;
    })}
    {numerals.map(value => {
      const coordinate = pointOnDial(value * 30, 88);
      return <text key={value} x={coordinate.x} y={coordinate.y + 5} textAnchor="middle" className="watch-dial-number">{value}</text>;
    })}
    <text x="140" y="101" textAnchor="middle" className="watch-dial-brand">HORTE</text>
    <text x="140" y="187" textAnchor="middle" className="watch-dial-zone">EAST AFRICA</text>
    <line x1={hourStart.x} y1={hourStart.y} x2={hourEnd.x} y2={hourEnd.y} className="watch-hand watch-hour-hand" />
    <line x1={minuteStart.x} y1={minuteStart.y} x2={minuteEnd.x} y2={minuteEnd.y} className="watch-hand watch-minute-hand" />
    <line x1={secondStart.x} y1={secondStart.y} x2={secondEnd.x} y2={secondEnd.y} className="watch-hand watch-second-hand" />
    <circle cx="140" cy="140" r="7" className="watch-center-outer" />
    <circle cx="140" cy="140" r="3.1" className="watch-center-inner" />
  </svg>;
}

const storageKey = (identity: string) => `horte-estate-watch-v1:${identity}`;

/** Local visual preference only; no changes to estate data, permissions or deadline enforcement. */
export function PremiumWatch({ identity, mobileMenu }: { identity: string; mobileMenu?: () => void }) {
  const [instant, setInstant] = useState<Date | null>(null);
  const [settings, setSettings] = useState<WatchSettings>(DEFAULT_WATCH_SETTINGS);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const update = () => setInstant(new Date());
    update();
    const interval = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, []);

  useEffect(() => {
    try { setSettings(normalizeWatchSettings(JSON.parse(window.localStorage.getItem(storageKey(identity)) || 'null'))); }
    catch { setSettings({ ...DEFAULT_WATCH_SETTINGS }); }
    setOpen(false);
  }, [identity]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); if (mobileMenu) mobileMenu(); else triggerRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, mobileMenu]);

  const updateSetting = (change: Partial<WatchSettings>) => {
    setSettings(previous => {
      const next = { ...previous, ...change };
      try { window.localStorage.setItem(storageKey(identity), JSON.stringify(next)); } catch { /* Private browsing may block storage. */ }
      return next;
    });
  };

  const clock = instant ? estateClockTime(instant, settings.hourFormat) : null;
  const hours = clock?.displayHour ?? '--';
  const minutes = clock?.displayMinute ?? '--';
  const seconds = clock?.displaySecond ?? '--';
  const isDaytime = clock ? clock.hour >= 6 && clock.hour < 18 : true;
  const timeLabel = clock ? `${hours}:${minutes}:${seconds} ${settings.hourFormat === '12' ? clock.meridiem : ''}`.trim() : 'Loading time';
  return <div className={`horte-watch watch-theme-${settings.theme}`} ref={rootRef} data-horte-watch="2026-12-15">
    <button type="button" className={`horte-watch-trigger ${open ? 'is-open' : ''}`} ref={triggerRef}
      aria-label={`Estate clock: ${timeLabel}, East Africa Time. Open clock settings`}
      aria-haspopup="dialog" aria-expanded={open} title="HORTE Watch — Uganda time" onClick={() => { mobileMenu?.(); setOpen(value => !value); }}>
      <span className="watch-trigger-icon"><Clock3 size={17} strokeWidth={1.9} /></span>
      {mobileMenu && <span className="profile-clock-label">HORTE Watch</span>}
      <span className="watch-trigger-copy"><strong>{hours}:{minutes}</strong><small>EAT</small></span>
      <ChevronDown size={14} className="watch-trigger-chevron" aria-hidden="true" />
    </button>
    {open && <section className="horte-watch-panel" role="dialog" aria-modal="false" aria-label="Estate watch and appearance settings">
      <div className="watch-panel-header">
        <span className="watch-panel-monogram"><Clock3 size={21} /></span>
        <span className="watch-panel-heading"><strong>HORTE TIMEPIECE</strong><small>Precision for every estate day</small></span>
        <button type="button" className="watch-panel-close" aria-label="Close watch" onClick={() => { setOpen(false); if (mobileMenu) mobileMenu(); else triggerRef.current?.focus(); }} ref={closeRef}><X size={18} /></button>
      </div>
      <div className="watch-stage">
        <div className="watch-stage-overline"><span className="watch-live-dot"/> LIVE · EAST AFRICA TIME <span>UTC +03:00</span></div>
        {settings.face === 'analog' ? <div className="watch-dial-wrap"><AnalogDial hour={clock?.hour ?? 0} minute={clock?.minute ?? 0} second={clock?.second ?? 0} label={`Analog watch showing ${timeLabel}, East Africa Time`} /></div>
          : <div className="watch-digital-face">
            <div className="watch-digital-glyph"><span>{hours}:{minutes}</span><span className="watch-digital-seconds">{seconds}<small>SEC</small></span></div>
            <div className="watch-digital-period">{settings.hourFormat === '12' ? clock?.meridiem : '24-HOUR DISPLAY'}</div>
            <div className="watch-digital-rule" />
            <span className="watch-digital-watermark">HORTE <span>•</span> EST. TIME</span>
          </div>}
        <div className="watch-stage-date"><span>{clock?.dateLabel ?? 'Loading current date'}</span>{isDaytime ? <Sun size={17} aria-label="Daytime"/> : <MoonStar size={17} aria-label="Nighttime"/>}</div>
      </div>
      <div className="watch-controls">
        <div className="watch-control-label"><span>DISPLAY STYLE</span><span>Tap to switch</span></div>
        <div className="watch-face-switch" role="group" aria-label="Clock face">
          <button type="button" className={settings.face === 'digital' ? 'selected' : ''} aria-pressed={settings.face === 'digital'} onClick={() => updateSetting({ face: 'digital' })}><span>08:30</span> Digital</button>
          <button type="button" className={settings.face === 'analog' ? 'selected' : ''} aria-pressed={settings.face === 'analog'} onClick={() => updateSetting({ face: 'analog' })}><Clock3 size={17} /> Analog</button>
        </div>
        <div className="watch-control-label watch-themes-label"><span>WATCH THEMES</span><span>Four finishes</span></div>
        <div className="watch-theme-grid" role="group" aria-label="Watch theme">
          {themes.map(theme => <button type="button" key={theme.id} aria-label={`${theme.label} theme`} aria-pressed={settings.theme === theme.id} onClick={() => updateSetting({ theme: theme.id })} className={`watch-theme-choice ${settings.theme === theme.id ? 'selected' : ''}`}>
            <span className={`watch-theme-swatch swatch-${theme.id}`}><span /></span><strong>{theme.label}</strong>
          </button>)}
        </div>
        <div className="watch-control-footer"><span>TIME FORMAT</span><div className="watch-format-switch" role="group" aria-label="Hour display format"><button type="button" className={settings.hourFormat === '12' ? 'selected' : ''} aria-pressed={settings.hourFormat === '12'} onClick={() => updateSetting({ hourFormat: '12' })}>12h</button><button type="button" className={settings.hourFormat === '24' ? 'selected' : ''} aria-pressed={settings.hourFormat === '24'} onClick={() => updateSetting({ hourFormat: '24' })}>24h</button></div></div>
        <p className="watch-safety-note">Display only. Estate deadlines are verified by the server, not this watch.</p>
      </div>
    </section>}
  </div>;
}
