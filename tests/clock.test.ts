import test from 'node:test';
import assert from 'node:assert/strict';
import { clockHandAngles, DEFAULT_WATCH_SETTINGS, ESTATE_CLOCK_ZONE, estateClockTime, normalizeWatchSettings, WATCH_THEMES } from '../lib/estate-clock';

test('watch always uses East Africa time rather than the viewer timezone', () => {
  assert.equal(ESTATE_CLOCK_ZONE, 'Africa/Kampala');
  const instant = new Date('2026-12-14T04:46:27.000Z');
  const reading = estateClockTime(instant);
  assert.deepEqual([reading.hour, reading.minute, reading.second], [7, 46, 27]);
  assert.equal(`${reading.displayHour}:${reading.displayMinute}:${reading.displaySecond}`, '07:46:27');
  assert.equal(reading.dateLabel, 'Monday, 14 December 2026');
});

test('watch rolls into Monday after Sunday night and never uses the UTC date', () => {
  const before = estateClockTime(new Date('2026-12-13T20:59:59.000Z'));
  const after = estateClockTime(new Date('2026-12-13T21:00:00.000Z'));
  assert.equal(before.shortDate, 'Sunday · 13 December');
  assert.equal(after.shortDate, 'Monday · 14 December');
  assert.equal(after.displayHour, '00');
  assert.equal(after.displaySecond, '00');
});

test('12-hour mode handles midnight, noon, and evening while analog stays 24-hour independent', () => {
  const midnight = estateClockTime(new Date('2026-12-13T21:05:00Z'), '12');
  const noon = estateClockTime(new Date('2026-12-14T09:05:00Z'), '12');
  const night = estateClockTime(new Date('2026-12-14T19:05:00Z'), '12');
  assert.deepEqual([midnight.displayHour, midnight.meridiem], ['12', 'AM']);
  assert.deepEqual([noon.displayHour, noon.meridiem], ['12', 'PM']);
  assert.deepEqual([night.displayHour, night.meridiem], ['10', 'PM']);
});

test('analog hands have natural rates and show twelve positions exactly', () => {
  assert.deepEqual(clockHandAngles(0, 0, 0), { hour: 0, minute: 0, second: 0 });
  assert.deepEqual(clockHandAngles(3, 15, 30), { hour: 97.75, minute: 93, second: 180 });
  assert.deepEqual(clockHandAngles(12, 0, 0), { hour: 0, minute: 0, second: 0 });
});

test('watch accepts exactly four finishes and safely rejects unknown saved preferences', () => {
  assert.deepEqual(WATCH_THEMES, ['forest', 'coffee', 'midnight', 'pearl']);
  assert.deepEqual(normalizeWatchSettings(null), DEFAULT_WATCH_SETTINGS);
  assert.deepEqual(normalizeWatchSettings({ theme: 'cyan', face: 'other', hourFormat: '99' }), DEFAULT_WATCH_SETTINGS);
  assert.deepEqual(normalizeWatchSettings({ theme: 'coffee', face: 'analog', hourFormat: '12' }), { theme: 'coffee', face: 'analog', hourFormat: '12' });
  assert.deepEqual(normalizeWatchSettings([]), DEFAULT_WATCH_SETTINGS);
});
