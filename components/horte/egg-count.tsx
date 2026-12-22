'use client';

import { useState } from 'react';
import { EGGS_PER_TRAY, eggCount, eggLabel } from '@/lib/eggs';
import { Field, Help, Input } from './ui';

export function EggCount({ onChange }: { onChange: (count: string) => void }) {
  const [trays, setTrays] = useState('');
  const [loose, setLoose] = useState('');
  const blank = !trays && !loose;
  function count(full: string, extra: string) {
    if (!full && !extra) return '';
    try { return String(eggCount(Number(full), Number(extra))); }
    catch { return ''; }
  }
  const total = count(trays, loose);
  return <>
    <Field label="Full trays" hint={'1 tray = ' + EGGS_PER_TRAY + ' eggs'}>
      <Input type="number" inputMode="numeric" step={1} min={!Number(loose) ? 1 : 0}
        required={!loose} placeholder="0" value={trays} onChange={e => {
          setTrays(e.target.value);
          onChange(count(e.target.value, loose));
        }}/>
    </Field>
    <Field label="Loose eggs" hint={'0 to ' + (EGGS_PER_TRAY - 1) + ' extra eggs'}>
      <Input type="number" inputMode="numeric" step={1} min={!Number(trays) ? 1 : 0}
        max={EGGS_PER_TRAY - 1} placeholder="0" value={loose} onChange={e => {
          setLoose(e.target.value);
          onChange(count(trays, e.target.value));
        }}/>
    </Field>
    <div className="full" aria-live="polite"><Help>
      {blank ? 'Enter trays, loose eggs or both.' : total ? <strong>{eggLabel(Number(total))}</strong> :
        'Use whole numbers. Each group of ' + EGGS_PER_TRAY + ' eggs counts as one full tray.'}
    </Help></div>
  </>;
}
