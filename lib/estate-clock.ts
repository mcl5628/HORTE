/** Presentation-only estate clock. Never use client time to enforce payroll deadlines. */
export const ESTATE_CLOCK_ZONE = 'Africa/Kampala';

export const WATCH_THEMES = ['forest', 'coffee', 'midnight', 'pearl'] as const;
export type WatchTheme = (typeof WATCH_THEMES)[number];
export type WatchFace = 'digital' | 'analog';
export type WatchHourFormat = '12' | '24';
export type WatchSettings = { theme: WatchTheme; face: WatchFace; hourFormat: WatchHourFormat };
export const DEFAULT_WATCH_SETTINGS: WatchSettings = { theme: 'forest', face: 'digital', hourFormat: '24' };

export function normalizeWatchSettings(value: unknown): WatchSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_WATCH_SETTINGS };
  const parsed = value as Record<string, unknown>;
  return {
    theme: WATCH_THEMES.some(theme => theme === parsed.theme) ? parsed.theme as WatchTheme : DEFAULT_WATCH_SETTINGS.theme,
    face: parsed.face === 'analog' || parsed.face === 'digital' ? parsed.face : DEFAULT_WATCH_SETTINGS.face,
    hourFormat: parsed.hourFormat === '12' || parsed.hourFormat === '24' ? parsed.hourFormat : DEFAULT_WATCH_SETTINGS.hourFormat,
  };
}

export type EstateClockTime = {
  hour: number;
  minute: number;
  second: number;
  displayHour: string;
  displayMinute: string;
  displaySecond: string;
  meridiem: 'AM' | 'PM';
  dateLabel: string;
  shortDate: string;
};

/** Reads one actual instant as the date/time in Uganda, regardless of the device's time zone. */
export function estateClockTime(instant: Date, hourFormat: WatchHourFormat = '24'): EstateClockTime {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: ESTATE_CLOCK_ZONE, hourCycle: 'h23',
    weekday: 'long', year: 'numeric', month: 'long', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  const hour = Number(values.hour), minute = Number(values.minute), second = Number(values.second);
  return {
    hour, minute, second,
    displayHour: hourFormat === '12' ? String(hour % 12 || 12).padStart(2, '0') : String(hour).padStart(2, '0'),
    displayMinute: String(minute).padStart(2, '0'),
    displaySecond: String(second).padStart(2, '0'),
    meridiem: hour < 12 ? 'AM' : 'PM',
    dateLabel: `${values.weekday}, ${Number(values.day)} ${values.month} ${values.year}`,
    shortDate: `${values.weekday} · ${Number(values.day)} ${values.month}`,
  };
}

export function clockHandAngles(hour: number, minute: number, second: number) {
  return {
    hour: ((hour % 12) + minute / 60 + second / 3600) * 30,
    minute: (minute + second / 60) * 6,
    second: second * 6,
  };
}
