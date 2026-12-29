import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrintableTeaTrend } from '../lib/analytics-print-chart';

test('PDF chart has concrete SVG paths and visible dots for the three recorded deliveries', () => {
  const plot = buildPrintableTeaTrend([
    { label: '14 Nov', fieldKg: 1800, factoryKg: 1750 },
    { label: '15 Nov', fieldKg: 2100, factoryKg: 0 },
    { label: '17 Nov', fieldKg: 2450, factoryKg: 2435 },
  ]);
  assert.match(plot.fieldPath, /^M[\d.]+,[\d.]+ L[\d.]+,[\d.]+/);
  assert.match(plot.factoryPath, /^M[\d.]+,[\d.]+ L[\d.]+,[\d.]+/);
  assert.equal(plot.fieldPoints.length, 3);
  assert.equal(plot.factoryPoints.length, 2);
  assert.equal(plot.grid.length, 5);
  assert.equal(plot.labels.length, 3);
  assert(plot.fieldPoints.every(point => point.y >= plot.plotTop && point.y <= plot.plotBottom));
  assert(plot.factoryPoints.every(point => point.y >= plot.plotTop && point.y <= plot.plotBottom));
});

test('Pending factory weight is omitted from printed factory curve, not represented as zero', () => {
  const plot = buildPrintableTeaTrend([
    { label: 'Tue', fieldKg: 1000, factoryKg: 0 },
    { label: 'Wed', fieldKg: 1200, factoryKg: 0 },
  ]);
  assert.equal(plot.factoryPath, '');
  assert.equal(plot.factoryPoints.length, 0);
  assert.equal(plot.fieldPoints.length, 2);
});

test('printed factory observations preserve an actual zero and break across a pending day', () => {
  const chart = buildPrintableTeaTrend([
    { label:'Mon', fieldKg:20, factoryKg:19 },
    { label:'Tue', fieldKg:10, factoryKg:null },
    { label:'Wed', fieldKg:5, factoryKg:0, matchedFieldKg:5 },
  ]);
  assert.deepEqual(chart.factoryPoints.map(p=>p.value),[19,0]);
  assert.equal(chart.factoryPath.split('M').length,3);
  assert.ok(!chart.factoryPath.includes('L'));
});

test('A one-day period prints a visible point, even without a full trend line', () => {
  const plot = buildPrintableTeaTrend([{ label: '15 Dec', fieldKg: 820.5, factoryKg: 800 }]);
  assert.equal(plot.fieldPoints.length, 1);
  assert.equal(plot.factoryPoints.length, 1);
  assert.equal(plot.labels.length, 1);
  assert.equal(plot.fieldPoints[0].x, plot.factoryPoints[0].x);
});

test('Axes remain finite and bounded for zero, fractional and malformed values', () => {
  const plot = buildPrintableTeaTrend([
    { label: 'Mon', fieldKg: 0, factoryKg: Number.NaN },
    { label: 'Tue', fieldKg: 0.25, factoryKg: Number.NEGATIVE_INFINITY },
    { label: 'Wed', fieldKg: -5, factoryKg: 0.2 },
  ]);
  assert(!/NaN|Infinity/.test(plot.fieldPath + plot.factoryPath));
  assert(plot.grid.every(row => Number.isFinite(row.y) && Number.isFinite(row.value)));
  assert(plot.fieldPoints.every(row => row.value >= 0));
  assert.equal(plot.factoryPoints.length, 1);
});

test('Long date ranges keep a manageable set of printed x-axis labels', () => {
  const plot = buildPrintableTeaTrend(Array.from({length:90}, (_, i) => ({ label: `Day ${i + 1}`, fieldKg: i * 2, factoryKg: i % 10 === 0 ? i : 0 })));
  assert.equal(plot.labels.length, 6);
  assert.equal(plot.labels[0].label, 'Day 1');
  assert.equal(plot.labels.at(-1)?.label, 'Day 90');
  assert.equal(plot.factoryPoints.length, 8);
});
