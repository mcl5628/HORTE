/**
 * Deterministic, dependency-free chart geometry for paper/PDF reporting.
 * Browser printing can interrupt the ResizeObserver/animation cycle used by
 * the on-screen Recharts chart, so the printed figure uses this fixed viewBox.
 * This helper never writes to estate data.
 */
export type TeaTrendPoint = Readonly<{
  label: string;
  fieldKg: number;
  factoryKg: number | null;
  matchedFieldKg?: number;
}>;

export type PaperChartPoint = Readonly<{
  x: number;
  y: number;
  value: number;
}>;

export type PaperChartGrid = Readonly<{
  y: number;
  value: number;
  label: string;
}>;

export type PaperChartLabel = Readonly<{
  x: number;
  label: string;
}>;

export type PrintableTeaTrend = Readonly<{
  width: number;
  height: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  fieldPath: string;
  factoryPath: string;
  fieldPoints: readonly PaperChartPoint[];
  factoryPoints: readonly PaperChartPoint[];
  grid: readonly PaperChartGrid[];
  labels: readonly PaperChartLabel[];
}>;

const WIDTH = 760;
const HEIGHT = 266;
const LEFT = 72;
const RIGHT = WIDTH - 18;
const TOP = 20;
const BOTTOM = HEIGHT - 43;

function validKg(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function axisStep(max: number): number {
  const rough = Math.max(max / 4, 0.001);
  const order = Math.pow(10, Math.floor(Math.log10(rough)));
  return ([1, 2, 2.5, 5, 10].find(v => v * order >= rough) ?? 10) * order;
}

function valueLabel(value: number): string {
  if (value >= 1000) return `${Number((value / 1000).toFixed(2))}k`;
  return `${Number(value.toFixed(2))}`;
}

function svgPath(points: readonly PaperChartPoint[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

export function buildPrintableTeaTrend(series: readonly TeaTrendPoint[]): PrintableTeaTrend {
  const rows = series.map(row => ({
    label: row.label,
    fieldKg: validKg(row.fieldKg),
    factoryKg: validKg(row.factoryKg ?? 0),
    matched: row.factoryKg !== null && Number.isFinite(row.factoryKg) &&
      (row.factoryKg > 0 || (row.factoryKg === 0 && !!row.matchedFieldKg)),
  }));
  const highest = Math.max(1, ...rows.map(row => Math.max(row.fieldKg, row.factoryKg)));
  const step = axisStep(highest);
  const topValue = step * 4;
  const yFor = (value: number) => BOTTOM - (value / topValue) * (BOTTOM - TOP);
  const xFor = (index: number) => rows.length <= 1 ? (LEFT + RIGHT) / 2 : LEFT + (index / (rows.length - 1)) * (RIGHT - LEFT);

  const fieldPoints = rows.map((row, i) => ({ x: xFor(i), y: yFor(row.fieldKg), value: row.fieldKg }));
  // A missing factory receipt is pending, not a 0 kg factory delivery.
  // Draw factory marks only for dates with an actually recorded factory weight.
  const segments: PaperChartPoint[][] = [];
  rows.forEach((row, i) => {
    if (!row.matched) return;
    if (!segments.length || series[i - 1].factoryKg === null) segments.push([]);
    segments[segments.length - 1].push({ x: xFor(i), y: yFor(row.factoryKg), value: row.factoryKg });
  });
  const labelCount = Math.min(6, rows.length);
  const labelIndices = [...new Set(Array.from({ length: labelCount }, (_, i) => labelCount <= 1 ? 0 : Math.round(i * (rows.length - 1) / (labelCount - 1))))];

  return {
    width: WIDTH,
    height: HEIGHT,
    plotLeft: LEFT,
    plotRight: RIGHT,
    plotTop: TOP,
    plotBottom: BOTTOM,
    fieldPath: svgPath(fieldPoints),
    factoryPath: segments.map(svgPath).join(' '),
    fieldPoints: fieldPoints.filter(point => point.value > 0),
    factoryPoints: segments.flat(),
    grid: Array.from({ length: 5 }, (_, i) => ({ value: step * i, y: yFor(step * i), label: valueLabel(step * i) })),
    labels: labelIndices.map(i => ({ x: xFor(i), label: rows[i].label })),
  };
}
