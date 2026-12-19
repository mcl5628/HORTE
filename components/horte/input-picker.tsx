'use client';
import { useMemo } from 'react';
import { CROP_LABELS, type Crop, type EstateState, type TeaInputEntry } from '@/lib/types';
import { availableInputs, teaStockKey, type TeaStockBalance } from '@/lib/tea-inputs';
import { Field, Select } from './ui';

type Props = {
  state: EstateState;
  field: Crop;
  date: string;
  product: string;
  category: string;
  unit: TeaInputEntry['unit'];
  quantity: string;
  onPick: (item: TeaStockBalance) => void;
};

export function InputPicker({ state, field, date, product, category, unit, quantity, onPick }: Props) {
  const items = useMemo(() => availableInputs(state, field, date), [state, field, date]);
  const key = teaStockKey({ product, category: category as TeaInputEntry['category'], unit });
  const selected = items.find((s) => s.key === key && s.available > 0);
  const left = selected ? Math.round((selected.available - Number(quantity)) * 1000) / 1000 : 0;
  const hint = !items.some((s) => s.available > 0)
    ? `No stock available for ${CROP_LABELS[field]} on this date. Check receipts and field assignments on Inputs.`
    : selected
      ? left < 0
        ? `Only ${selected.available} ${unit} available. Reduce the quantity.`
        : `${selected.available} ${unit} available for this date · ${left} ${unit} left after approval`
      : 'Select an approved product. The unit comes from the store.';
  return (
    <Field
      className="full stock-picker"
      label="Product from Inputs"
      hint={selected?.purpose ? selected.purpose + ' · ' + hint : hint}
    >
      <Select
        required
        value={selected?.key || ''}
        onChange={(e) => {
          const item = items.find((s) => s.key === e.target.value);
          if (item) onPick(item);
        }}
      >
        <option value="" disabled>
          Select a product
        </option>
        {items.map((s) => (
          <option key={s.key} value={s.key} disabled={s.available <= 0}>
            {s.product} · {s.category} · {s.available} {s.unit}
          </option>
        ))}
      </Select>
    </Field>
  );
}
