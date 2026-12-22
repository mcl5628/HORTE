'use client';

import { useState, type FormEvent } from 'react';
import { animalLabel, animalRegister } from '@/lib/animals';
import { money, prettyDate, todayKampala } from '@/lib/format';
import { EGGS_PER_TRAY } from '@/lib/eggs';
import { livestockUnits, priceOrder, products, sellingPrice, type Product } from '@/lib/livestock';
import type { PageProps } from '@/lib/types';
import { Badge, Button, Empty, Field, Help, Input, Modal, Panel, Select, Submit } from './ui';

type Target = { product: Product; animalId?: string };

export function LivestockPrices({ props }: { props: PageProps }) {
  const { actor, state } = props;
  const today = actor.today || todayKampala();
  const manager = actor.roles.includes('manager');
  const [target, setTarget] = useState<Target>();
  const [filter, setFilter] = useState('');
  const prices = [...(state.livestockPrices ?? [])].sort(priceOrder);
  const history = prices.filter(p => !filter || p.product === filter);
  const animals = animalRegister(state.livestockEntries ?? [], today).filter(a => a.count > 0);
  const rows: Target[] = (Object.keys(products) as Product[]).map(product => ({ product }));
  for (const animal of animals) {
    if (sellingPrice(prices, animal.species, today, animal.id)?.animalId)
      rows.push({ product: animal.species, animalId: animal.id });
  }
  return <div className="stack">
    <Panel>
      <div className="panel-header"><div>
        <h2>Selling prices</h2>
        <p>Prices for {prettyDate(today)}. A price set for an ear tag or poultry batch takes priority over the standard price.</p>
      </div></div>
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>Product</th><th>Price per unit</th><th>Effective from</th><th>Set by</th>{manager && <th>Manage</th>}</tr></thead>
        <tbody>{rows.map(row => {
          const price = sellingPrice(prices, row.product, today, row.animalId);
          return <tr key={row.animalId ?? row.product}>
            <td><strong>{products[row.product]}</strong>{price?.animalLabel && <small>{price.animalLabel}</small>}</td>
            <td>{price?.unitPrice ? <strong>{money(price.unitPrice)} / {livestockUnits[row.product]}</strong> : <Badge tone="amber">Not set</Badge>}</td>
            <td>{price ? prettyDate(price.effectiveFrom) : '—'}</td>
            <td>{price?.recordedName ?? '—'}</td>
            {manager && <td><Button variant="secondary" onClick={() => setTarget(row)}>{price ? 'Update price' : 'Set price'}</Button></td>}
          </tr>;
        })}</tbody>
      </table></div>
    </Panel>
    <Panel>
      <div className="toolbar">
        <h2>Price history</h2>
        <Select aria-label="Filter price history" style={{ width: 'auto' }} value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">All products</option>
          {Object.entries(products).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </Select>
      </div>
      {!history.length ? <Empty title="No prices recorded" description="The manager sets a price before the clerk can record a sale."/> :
        <div className="table-wrap"><table className="data-table">
          <thead><tr><th>Effective from</th><th>Product</th><th>Price per unit</th><th>Manager</th><th>Note</th></tr></thead>
          <tbody>{history.map(p => <tr key={p.id}>
            <td>{prettyDate(p.effectiveFrom)}{p.effectiveFrom > today && <small>Scheduled</small>}</td>
            <td>{products[p.product]}{p.animalLabel && <small>{p.animalLabel}</small>}</td>
            <td>{p.unitPrice ? money(p.unitPrice) + ' / ' + (p.product === 'eggs' && !p.priceUnit ? 'egg (historical)' : livestockUnits[p.product]) : 'Use standard price'}</td>
            <td>{p.recordedName}<small>{new Date(p.recordedAt).toLocaleString('en-GB', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' })}</small></td>
            <td>{p.note || '—'}</td>
          </tr>)}</tbody>
        </table></div>}
    </Panel>
    {manager && target && <PriceForm props={props} target={target} today={today} close={() => setTarget(undefined)}/>}
  </div>;
}

function PriceForm({ props, target, today, close }: { props: PageProps; target: Target; today: string; close: () => void }) {
  const { product } = target;
  const { state, dispatch, busy } = props;
  const [from, setFrom] = useState(today);
  const [animalId, setAnimalId] = useState(target.animalId ?? '');
  const [restore, setRestore] = useState(false);
  const [amount, setAmount] = useState('');
  const animalProduct = product === 'birds' || product === 'cattle';
  const eligible = animalProduct ? animalRegister(state.livestockEntries ?? [], from).filter(a => a.species === product && a.count > 0) : [];
  const current = sellingPrice(state.livestockPrices, product, from, animalId);
  const standard = sellingPrice(state.livestockPrices, product, from);
  const useStandard = restore && !!current?.animalId;
  const unavailable = !!animalId && !eligible.some(a => a.id === animalId);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable) return;
    const note = new FormData(event.currentTarget).get('note');
    if (await dispatch('livestock.price', { product, effectiveFrom: from, animalId: animalId || undefined,
      ...(product === 'eggs' && { priceUnit: 'tray' }),
      unitPrice: useStandard ? null : Number(amount), note })) close();
  }
  return <Modal open onClose={close} title={'Set selling price · ' + products[product]}
    description="New sales use the price in effect on the sale date. Existing sales keep their recorded prices.">
    <form className="stack" onSubmit={save}>
      <Field label="Effective from">
        <Input type="date" required value={from} onChange={e => {
          const day = e.target.value;
          setFrom(day);
          setRestore(false);
        }}/>
      </Field>
      {animalProduct && <Field label={product === 'cattle' ? 'Cattle price applies to' : 'Chicken price applies to'}>
        <Select value={animalId} onChange={e => { setAnimalId(e.target.value); setRestore(false); setAmount(''); }}>
          <option value="">Standard price</option>
          {unavailable && <option value={animalId} disabled>Unavailable on this date</option>}
          {eligible.map(a => <option key={a.id} value={a.id}>{animalLabel(a)}</option>)}
        </Select>
      </Field>}
      <Help>{current?.unitPrice ? 'Current price for this date · ' + money(current.unitPrice) + ' per ' + livestockUnits[product]
        : 'No price set for this date.'}</Help>
      {current?.animalId && <Field label="Pricing">
        <Select value={useStandard ? 'standard' : 'specific'} onChange={e => setRestore(e.target.value === 'standard')}>
          <option value="specific">Set a specific price</option>
          <option value="standard">Use standard price</option>
        </Select>
      </Field>}
      {useStandard ? <Help>{standard?.unitPrice ? 'Standard price · ' + money(standard.unitPrice) :
        'No standard price is set. Sales will be unavailable until one is entered.'}</Help> :
        <Field label={'UGX per ' + livestockUnits[product]} hint={product === 'eggs' ? 'One full tray contains ' + EGGS_PER_TRAY + ' eggs.' : undefined}>
          <Input type="number" min={1} step={1} required value={amount} onChange={e => setAmount(e.target.value)}/>
        </Field>}
      <Field label="Price note (optional)"><Input name="note" maxLength={250}/></Field>
      <div className="form-actions">
        <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
        {unavailable ? <Button type="submit" disabled>Save selling price</Button> : <Submit busy={busy}>Save selling price</Submit>}
      </div>
    </form>
  </Modal>;
}
