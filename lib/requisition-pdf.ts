import { summarizeRequisition, supplementFigures, workLabel } from './requisition-summary';
import { legacyRequisitionPdf } from './requisition-pdf-legacy';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEAM_LABELS, type PayRequisition } from './types';
import { money, number, prettyDate, weekLabel } from './format';

// Dependency-free A4 PDF writer. Standard PDF fonts, vector text/tables,
// and the estate's approved print artwork. No browser or Internet needed.
const W = 595.28,
  H = 841.89,
  M = 40,
  BODY = W - 2 * M;
const GREEN = '0.10 0.32 0.20',
  DARK = '0.10 0.17 0.14',
  GREY = '0.35 0.42 0.38';
function pdfText(value: unknown) {
  // WinAnsi handles Latin-script records; unsupported glyphs are escaped as
  // readable Unicode code points rather than silently omitting characters.
  const chars = Array.from(String(value ?? '').replace(/[\r\n\t]+/g, ' '));
  const cp: Record<string, number> = {
    '–': 150,
    '—': 151,
    '’': 146,
    '‘': 145,
    '“': 147,
    '”': 148,
    '…': 133,
    '•': 149,
    '€': 128,
  };
  return Buffer.from(
    chars.flatMap((ch) => {
      const c = ch.codePointAt(0)!;
      return c >= 32 && c <= 255
        ? [c]
        : cp[ch]
          ? [cp[ch]]
          : Array.from(`[U+${c.toString(16).toUpperCase()}]`).map((x) => x.charCodeAt(0));
    }),
  ).toString('hex');
}
function safeText(v: unknown) {
  return String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\xff–—’‘“”…•€]/gu, (c) => `[U+${c.codePointAt(0)!.toString(16).toUpperCase()}]`);
}
// Conservative wrapping avoids overflowing even with long expense references.
function wrap(v: unknown, width: number, size: number) {
  const max = Math.max(1, Math.floor(width / (size * 0.62)));
  const result: string[] = [];
  let row = '';
  for (const word of safeText(v).split(/\s+/)) {
    let w = word;
    if (row && row.length + 1 + w.length > max) {
      result.push(row);
      row = '';
    }
    while (w.length > max) {
      result.push(w.slice(0, max));
      w = w.slice(max);
    }
    if (w) row += (row ? ' ' : '') + w;
  }
  if (row || !result.length) result.push(row);
  return result;
}
function at(iso: string) {
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Kampala',
      dateStyle: 'medium',
      timeStyle: 'short',
      hourCycle: 'h23',
    }).format(new Date(iso)) + ' EAT'
  );
}
function jpegSize(buf: Buffer) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i++] !== 255) throw Error('Invalid report artwork');
    const marker = buf[i++];
    const n = buf.readUInt16BE(i);
    if ([192, 193, 194].includes(marker))
      return { height: buf.readUInt16BE(i + 3), width: buf.readUInt16BE(i + 5) };
    i += n;
  }
  throw Error('Invalid report artwork');
}
export function requisitionPdf(r: PayRequisition): Uint8Array {
  if (!r.cutoffDate) return legacyRequisitionPdf(r);
  if (!r.approvedAt || !r.approvedByName) throw Error('Manager approval is required.');
  const artwork = ['horte-requisition-logo.jpg', 'horte-requisition-stamp.jpg'].map((file) => {
    const buffer = readFileSync(join(process.cwd(), 'public', file));
    return { buffer, ...jpegSize(buffer) };
  });
  const pages: string[][] = [];
  let commands: string[] = [];
  let y = 0;
  const text = (v: unknown, x: number, top: number, size = 10, bold = false, color = DARK) =>
    commands.push(
      `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${(H - top - size).toFixed(2)} Tm <${pdfText(v)}> Tj ET`,
    );
  const rect = (x: number, top: number, w: number, h: number, color: string) =>
    commands.push(`${color} rg ${x.toFixed(2)} ${(H - top - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const line = (top: number) => rect(M, top, BODY, 0.6, '0.82 0.86 0.83');
  function img(index: number, x: number, top: number, maxW: number, maxH: number) {
    const a = artwork[index],
      scale = Math.min(maxW / a.width, maxH / a.height),
      w = a.width * scale,
      h = a.height * scale;
    commands.push(
      `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(H - top - h).toFixed(2)} cm /I${index} Do Q`,
    );
  }
  function begin() {
    const first = pages.length === 0;
    commands = [];
    pages.push(commands);
    if (first) {
      img(0, M, 25, 105, 52);
      img(1, W - M - 80, 18, 80, 80);
      text('PAY REQUISITION', M + 121, 30, 20, true, GREEN);
      text('Hippos of the River Tea Estate', M + 121, 58, 11, true);
      text(
        r.paymentDate
          ? `Request day: ${prettyDate(r.cutoffDate!)}   |   Intended payment: ${prettyDate(r.paymentDate)}`
          : `Working week: ${weekLabel(r.weekStart)} | Through ${prettyDate(r.cutoffDate!)}`,
        M,
        86,
        10,
        false,
        GREY,
      );
      text(`Reference: ${r.id}`, M, 102, 9, false, GREY);
      line(118);
      y = 128;
    } else {
      img(0, M, 25, 91, 43);
      img(1, W - M - 60, 23, 60, 60);
      text('PAY REQUISITION', M + 105, 29, 16, true, GREEN);
      text(weekLabel(r.weekStart), M + 105, 51, 10, false, GREY);
      text(r.id, M, 82, 8, false, GREY);
      line(98);
      y = 109;
    }
  }
  function ensure(height: number) {
    if (y + height > H - 54) begin();
  }
  function heading(title: string) {
    ensure(47);
    y += 8;
    text(title, M, y, 13, true, GREEN);
    y += 24;
  }
  function paragraph(value: unknown, size = 10) {
    const lines = wrap(value, BODY, size);
    for (const t of lines) {
      ensure(size + 5);
      text(t, M, y, size);
      y += size + 4;
    }
    y += 3;
  }
  function table(headers: string[], widths: number[], rows: string[][]) {
    const size = 9;
    function header() {
      rect(M, y, BODY, 24, '0.90 0.94 0.90');
      let x = M;
      headers.forEach((h, i) => {
        text(h, i === headers.length - 1 ? W - M - 68 : x + 6, y + 7, 8.5, true, GREEN);
        x += widths[i];
      });
      y += 24;
    }
    ensure(50);
    header();
    for (const [idx, row] of rows.entries()) {
      const lines = row.map((v, i) => wrap(v, widths[i] - 12, size));
      const height = Math.max(...lines.map((v) => v.length)) * 12 + 8;
      if (height > H - 260) {
        paragraph('Detailed entry: ' + row.join(' | '), 9);
        continue;
      }
      if (y + height > H - 54) {
        begin();
        header();
      }
      if (idx % 2 === 1) rect(M, y, BODY, height, '0.97 0.98 0.97');
      let x = M;
      lines.forEach((cell, i) => {
        cell.forEach((t, j) => {
          // Both tables end with whole UGX amounts. Helvetica uses 556 units
          // for a digit and 278 for a comma per 1000 units of font size.
          const amount = i === headers.length - 1;
          const left = amount
            ? W - M - 6 - size * (t.length * 0.556 - (t.match(/,/g)?.length ?? 0) * 0.278)
            : x + 6;
          text(t, left, y + 4 + j * 12, size, i === 0 || row[0] === 'TOTAL FUNDING REQUESTED');
        });
        x += widths[i];
      });
      line(y + height);
      y += height;
    }
    y += 8;
  }
  const summary = summarizeRequisition(r);
  begin();
  paragraph(`Prepared by ${r.submittedByName}   |   ${at(r.submittedAt)}`, 9);
  paragraph(`Approved by ${r.approvedByName}   |   ${at(r.approvedAt)}`, 9);
  paragraph(
    `Director submission · ${r.directorSubmittedAt ? `${r.directorSubmittedByName}   |   ${at(r.directorSubmittedAt)}` : 'Not yet submitted'}`,
    9,
  );
  ensure(64);
  rect(M, y, BODY, 51, '0.90 0.94 0.90');
  text('TOTAL FUNDING REQUESTED', M + 12, y + 8, 9, true, GREEN);
  text(money(r.total), M + 12, y + 21, 19, true, GREEN);
  text(r.kind === 'supplementary' ? 'SUPPLEMENTARY REQUEST' : r.paymentDate ? 'RECORDED WORK' : 'WEEKLY REQUEST', M + 280, y + 9, 9, true, GREEN);
  if (r.payrollSupplement) {
    const basis = r.payrollSupplement;
    const figures = supplementFigures(basis);
    text('Approved payroll · Wages only', M + 280, y + 26, 9);
    y += 56;
    heading('Supplementary payroll requisition');
    paragraph('Original requisition ' + basis.originalId, 9);
    paragraph('Approved payroll ' + basis.payrollId, 9);
    paragraph('Green leaf · ' + figures.leaf, 10);
    table(['Reconciliation at submission', 'Amount (UGX)'], [BODY - 145, 145], [
      ...figures.rows.map(([name, value]) => [name, number(value, 0)]),
      ['TOTAL FUNDING REQUESTED', number(basis.amount, 0)],
    ]);
    paragraph('Only the remaining increase in approved wages is requested. Supplier funds are excluded.', 9);
  } else {
    text(
      `${number(summary.workers)} ${summary.workers === 1 ? 'worker' : 'workers'}  |  ${number(summary.casualDays)} casual ${summary.casualDays === 1 ? 'day' : 'days'}  |  ${number(summary.fieldKg, 3)} kg`,
      M + 280,
      y + 26,
      9,
    );
    y += 56;
    heading(r.paymentDate ? 'Recorded wages by team' : 'Wages by team');
    if (!summary.workers) paragraph('No recorded wages in this request.');
    else {
      table(
        ['Team', 'Workers', 'Work claimed', 'Rate (UGX)', 'Wages (UGX)'],
        [115, 62, 113, 106, BODY - 396],
        summary.teams.map((row) => [
          TEAM_LABELS[row.team],
          number(row.workers),
          workLabel(row),
          row.rate,
          number(row.wages, 0),
        ]),
      );
      paragraph(`Casual wages: ${money(r.actualCasual)}   |   Plucking wages: ${money(r.actualLeaf)}`, 9);
      if (r.kind === 'supplementary')
        paragraph('Only work left out of earlier requests is included in these wages.', 9);
    }
    if (summary.estimates.length) {
      ensure(100);
      heading('Funding estimates');
      paragraph('All registered casuals are expected on payment day. Final wages use actual attendance and field kg.', 9);
      table(
        ['Estimate', 'Date', 'Quantity', 'Rate (UGX)', 'Wages (UGX)'],
        [117, 90, 94, 104, BODY - 405],
        summary.estimates.map(e => [e.label, e.date, e.quantity, e.rate, number(e.amount, 0)]),
      );
    }
    ensure(summary.estimates.length ? 235 : 165);
    heading('Funding summary');
    table(
      ['Funding category', 'Amount (UGX)'],
      [BODY - 145, 145],
      [
        ...summary.funding.map(([name, value]) => [name, number(value, 0)]),
        ['TOTAL FUNDING REQUESTED', number(r.total, 0)],
      ],
    );
    ensure(82);
    heading('Attendance through ' + prettyDate(r.cutoffDate));
    paragraph(summary.attendance, 9);
    paragraph('Staff days: ' + summary.staff, 9);
    if (r.expenses.length) {
      ensure(122);
      heading(`Approved expenses (${r.expenses.length})`);
      for (const e of r.expenses) {
        const x = e.expense;
        ensure(80);
        paragraph(
          `${x.date} | ${x.category.toUpperCase()} | ${x.crop} | ${x.supplier} | Requested: ${money(e.requested)}`,
          10,
        );
        paragraph(x.description, 9);
        paragraph(
          `Recorded: ${money(x.amount)} | Paid: ${money(x.paid)} | Ref: ${x.reference || 'Not specified'}${x.attachmentId ? ' | Evidence attached' : ''}`,
          9,
        );
        if (x.asset || x.deliveryId)
          paragraph(
            [x.asset && 'Asset: ' + x.asset, x.deliveryId && 'Delivery: ' + x.deliveryId]
              .filter(Boolean)
              .join(' | '),
            9,
          );
        if (e.carryReason) paragraph(`PRIOR-WEEK EXPLANATION: ${e.carryReason}`, 9);
        line(y);
        y += 7;
      }
    }
  }
  for (const [i, page] of pages.entries()) {
    commands = page;
    line(H - 43);
    text('HORTE | Manager-approved pay requisition', M, H - 32, 8, false, GREY);
    text(`Page ${i + 1} of ${pages.length}`, W - M - 76, H - 32, 8, false, GREY);
  }
  const objects: Buffer[] = [];
  const add = (value: string | Buffer) => {
    objects.push(typeof value === 'string' ? Buffer.from(value, 'ascii') : value);
    return objects.length;
  };
  const stream = (data: Buffer, dict = '') =>
    Buffer.concat([
      Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`),
      data,
      Buffer.from('\nendstream'),
    ]);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const images = artwork.map((a) =>
    add(
      stream(
        a.buffer,
        `/Type /XObject /Subtype /Image /Width ${a.width} /Height ${a.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
      ),
    ),
  );
  const pageIds = pages.map((cmd) => {
    const content = add(stream(Buffer.from(cmd.join('\n'), 'ascii')));
    return add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /I0 ${images[0]} 0 R /I1 ${images[1]} 0 R >> >> /Contents ${content} 0 R >>`,
    );
  });
  objects[1] = Buffer.from(
    `<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] >>`,
  );
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let len = chunks[0].length;
  const offsets = [0];
  for (const [i, obj] of objects.entries()) {
    offsets.push(len);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), obj, Buffer.from('\nendobj\n')]);
    chunks.push(b);
    len += b.length;
  }
  chunks.push(
    Buffer.from(
      `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets
        .slice(1)
        .map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
        .join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`,
    ),
  );
  return new Uint8Array(Buffer.concat(chunks));
}
