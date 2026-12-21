import type { PayrollSupplement } from '@/lib/types';
import { money } from '@/lib/format';
import { supplementFigures } from '@/lib/requisition-summary';

export function SupplementSummary({ basis }: { basis: PayrollSupplement }) {
  const { leaf, rows } = supplementFigures(basis);
  return <div className="req-summary">
    <div className="req-heading"><h3>Supplementary payroll requisition</h3><p>Plucking wages</p></div>
    <p className="muted" style={{ overflowWrap: 'anywhere' }}>Original requisition {basis.originalId}</p>
    <p><strong>Green leaf</strong> · {leaf}</p>
    <div className="req-funding">
      <dl className="req-breakdown">{rows.map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}</dl>
      <div className="req-total">
        <span>Additional funding</span><strong>{money(basis.amount)}</strong>
        <span>Supplier funds excluded</span>
      </div>
    </div>
  </div>;
}
