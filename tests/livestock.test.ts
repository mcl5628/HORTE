import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, emptyState } from '../lib/domain';
import { availableForSale, livestockSummary, sellingPrice } from '../lib/livestock';
import { filterReceiptBook, receiptBook, saleReference, salesDocument, type BookFilter } from '../lib/sales-receipt';
import { wasPrinted } from '../lib/sales-receipt';
import { nextReceiptSerial, pageLabel, pageNumber, shillingsInWords } from '../lib/receipt-numbers';
import { eggCount, eggLabel, eggStockThrough } from '../lib/eggs';
import { animalAge, animalAgeLabel, animalRegister, saleAnimals, unassigned } from '../lib/animals';
import { approvedValue, curveData, dayTotal, sessionIndex, trend } from '../lib/animal-production';
import { attentionVisible, buildAttention } from '../lib/attention';
import { previousWeekDrafts } from '../lib/drafts';
import { suspensionWarnings } from '../lib/estate-settings';
import { transferReferenceUsed } from '../lib/mobile-money';
import type { Actor, Role } from '../lib/types';

const today = '2026-12-20';
function account(role: Role, id: string = role): Actor {
  return { id, email: id + '@example.test', name: id, today, roles: [role] };
}
const clerk = account('clerk'), manager = account('manager'), other = account('manager','other'), director = account('director');
const buyerContact = { buyerPhone: '0700 000 001', buyerAddress: 'Market Road, Fort Portal' };
const cash = { method: 'cash', managerEmail: manager.email, reference: 'RC-12' };
function farm() {
  let state = emptyState();
  state.members = [manager,other].map(a => ({ ...a, authUserId: a.id, active: true }));
  function act(actor: Actor, type: string, payload: Record<string, unknown>) {
    state = applyAction(state, { type: 'livestock.' + type, payload: { date: today, ...payload } }, actor);
    return type === 'price' ? state.livestockPrices!.at(-1)!.id : state.livestockEntries!.at(-1)!.id;
  }
  const record = (payload: Record<string, unknown>) => act(clerk, 'record', payload);
  const approve = (id: string, actor = manager) => act(actor, 'review', { id, decision: 'approve' });
  const reject = (id: string) => act(manager, 'review', { id, decision: 'reject', reason: 'Correction needed' });
  const summary = () => livestockSummary(state.livestockEntries);
  const alerts = (a: Actor) => buildAttention(state,a,new Date(today+'T12:00:00+03:00')).filter(item => item.id.startsWith('livestock-'));
  return { act, record, approve, reject, summary, alerts, read: () => state };
}
const production = { kind: 'production', product: 'milk', quantity: 4.125 };
const cow = { kind: 'register', product: 'cattle', code: 'UG-001', name: 'Bella', stage: 'milking', count: 1, source: 'opening' };
const batch = { kind: 'register', product: 'birds', code: 'P-01', stage: 'layer', count: 6, source: 'existing' };


function milkSales() {
  const f = farm();
  f.approve(f.record({kind:'opening', product:'milk', quantity:10}));
  f.act(manager,'price',{product:'milk',effectiveFrom:today,unitPrice:2000});
  const order = {kind:'sale', product:'milk', quantity:3, ...buyerContact, buyer:'Same buyer'};
  return { ...f, order, decide: (id:string, decision='approve') =>
    f.act(director,'receive',{id,decision,reason:'Verify stock again'}) };
}

test('estate issues and losses require distinct book lines and are checked again at approval', () => {
  const f = milkSales();
  const issue = {kind:'use',product:'milk',quantity:3,note:'Kitchen book 22'};
  const first = f.record(issue);
  assert.throws(() => f.record({...issue,note:'  KITCHEN   book 22 '}), /Matching/);
  f.approve(first);
  assert.throws(() => f.record(issue), /Matching/);
  assert.equal(f.summary().stock.milk,7);
  const duplicate = f.record({...issue,bookLine:'23'});
  f.read().livestockEntries!.at(-1)!.bookLine = '';
  assert.throws(() => f.approve(duplicate),/Matching/);
  f.reject(duplicate);
  f.approve(f.record({...issue,bookLine:'23'}));
  const loss = {...issue,kind:'loss',quantity:1,note:'Spill'};
  f.reject(f.record(loss));
  f.approve(f.record(loss));
  assert.throws(() => f.record(loss), /Matching/);
  assert.equal(f.summary().stock.milk,3);
});

test('a later split consumes only its share of a backdated sale and subsequent health records keep one bird', () => {
  for (const health of [true,false]) {
    const f = farm(), date = '2026-12-15';
    const animalId = f.record({...batch,count:100,source:'opening',date});
    f.approve(animalId);
    f.approve(f.record({kind:'change',animalId,date:'2026-12-18',stage:'resting',count:60,code:'P-02',note:'Split'}));
    if (health) f.approve(f.record({kind:'health',animalId,note:'Inspection'}));
    const limit = health ? 39 : 40;
    assert.equal(saleAnimals(f.read().livestockEntries!,'birds',date)[0].count,limit);
    f.act(manager,'price',{product:'birds',unitPrice:5000,effectiveFrom:date});
    const sale = {kind:'sale',animalId,product:'birds',...buyerContact, buyer:'Buyer',date};
    assert.throws(() => f.record({...sale,quantity:limit+1}));
    f.approve(f.record({...sale,quantity:limit}));
    assert.deepEqual(animalRegister(f.read().livestockEntries!).map(a=>a.count),[40-limit,60]);
    assert.equal(f.summary().stock.birds,100-limit);
  }
});

test('a departure exemption completes the day without a false reading and is voided when the animal returns', () => {
  const f = farm();
  const animalId = f.record(cow);
  f.approve(animalId);
  const evening = {...production,animalId,session:'evening',notApplicable:true,quantity:0,note:'Sold at noon'};
  f.approve(f.record({...production,animalId,session:'morning',quantity:4}));
  assert.throws(() => f.record(evening));
  f.act(manager,'price',{product:'cattle',effectiveFrom:today,unitPrice:500000});
  const saleId = f.record({kind:'sale',product:'cattle',animalId,quantity:1,...buyerContact, buyer:'Farm'});
  f.approve(saleId);
  assert.throws(() => f.record({...evening,note:''}));
  assert.throws(() => f.record({...evening,quantity:1}));
  const id = f.record(evening);
  const curve = () => curveData(f.read().livestockEntries!,'cattle',today,today).rows[0].herd;
  assert.equal(curve(),null);
  f.approve(id);
  assert.equal(curve(),4);
  assert.equal(approvedValue(sessionIndex(f.read().livestockEntries!)(today,animalId).evening),null);
  assert.equal(f.summary().stock.milk,4);
  const reverse = f.record({kind:'reversal',saleId,stockVerified:true,note:'Sale cancelled before departure'});
  f.act(director,'receive',{id:reverse,decision:'approve'});
  assert.equal(curve(),null);
  assert.equal(saleAnimals(f.read().livestockEntries!,'cattle',today).length,1);
  f.approve(f.record({...production,session:'evening',animalId,quantity:2}));
  assert.equal(curve(),6);
});

test('unusual daily egg totals require explanation and age corrections carry a review warning', () => {
  const f = farm();
  const animalId = f.record({...batch,source:'opening',count:20});
  f.approve(animalId);
  const eggs = {kind:'production',animalId,product:'eggs',quantity:15};
  const morning = f.record({...eggs,session:'morning'});
  assert.throws(() => f.record({...eggs,session:'afternoon',quantity:1985}), /2000 eggs/);
  const extra = f.record({...eggs,session:'afternoon',quantity:6,note:'Late eggs'});
  assert.match(f.read().livestockEntries!.at(-1)!.warning!,/21 eggs/);
  f.approve(extra);
  f.approve(morning);
  const tag = f.record(cow);
  f.approve(tag);
  f.record({kind:'change',animalId:tag,stage:'femaleCalf',note:'Correct initial registration'});
  assert.match(f.read().livestockEntries!.at(-1)!.warning!,/Earlier age/);
});

test('identical invoices remain distinct and an approved reversal restores stock and reconciles a split refund', () => {
  const f = milkSales();
  const first = f.record(f.order), second = f.record(f.order);
  f.approve(first);
  f.approve(second);
  const [a,b] = f.summary().sales;
  assert.notEqual(saleReference(a.sale),saleReference(b.sale));
  assert.equal(salesDocument(f.read(),b.sale).reference,saleReference(b.sale));
  const payment = f.record({kind:'payment',saleId:second,amount:4500,...cash});
  const correction = {kind:'reversal',saleId:second,note:'Buyer returned stock',stockVerified:true,reference:'RF-99',directorRefund:2000,holderId:manager.id};
  assert.throws(() => f.record(correction), /pending payments/);
  f.approve(payment);
  assert.deepEqual(f.summary().sales.map(s=>s.balance),[6000,1500]);
  assert.throws(() => f.record(correction), /director/);
  f.decide(f.act(manager,'handover',{method:'cash',amount:2000,reference:'HD-1'}));
  assert.throws(() => f.record({...correction,note:''}));
  assert.throws(() => f.record({...correction,stockVerified:false}));
  assert.throws(() => f.record({...correction,reference:'rc12'}));
  const rejected = f.record(correction);
  f.decide(rejected,'reject');
  const id = f.record(correction);
  assert.throws(() => f.approve(id));
  assert.throws(() => f.record(correction));
  assert.throws(() => f.record({kind:'payment',saleId:second,amount:1500,...cash,reference:'C2'}));
  assert.throws(() => f.act(manager,'handover',{method:'cash',amount:1,reference:'HD-2'}));
  assert.equal(f.summary().stock.milk,4);
  f.decide(id);
  const s = f.summary();
  assert.deepEqual([s.sold,s.collected,s.handedOver,s.held,s.due,s.stock.milk],[6000,0,0,0,6000,7]);
  assert.equal(availableForSale(f.read().livestockEntries!,'milk',today),7);
  assert.equal(s.sales[0].sale.id,first);
  assert.equal(f.read().livestockEntries!.find(e => e.id === second)!.status,'approved');
  assert.throws(() => salesDocument(f.read(),b.sale),/reversed/);
  assert.ok(!receiptBook(f.read()).some(row => row.sale.id === b.sale.id));
  assert.equal(receiptBook(f.read(),'numbered').find(row=>row.sale.id===b.sale.id)?.stamp,'Cancelled');
  assert.equal(nextReceiptSerial(f.read()),3);
  assert.throws(() => f.decide(id));
  assert.throws(() => f.record(correction));
  f.approve(f.record({...f.order,quantity:7}));
  assert.equal(f.summary().stock.milk,0);
});

test('corrected egg sale restores tray carry and a new invoice can use the released eggs', () => {
  const f = farm();
  f.approve(f.record({kind:'opening',product:'eggs',quantity:31}));
  f.act(manager,'price',{product:'eggs',priceUnit:'tray',effectiveFrom:today,unitPrice:12000});
  const order = {kind:'sale',product:'eggs',quantity:30,...buyerContact, buyer:'Shop'};
  const saleId = f.record(order);
  f.approve(saleId);
  const id = f.record({kind:'reversal',saleId,note:'Wrong invoice',stockVerified:true});
  f.act(director,'receive',{id,decision:'approve'});
  assert.equal(eggStockThrough(f.read().livestockEntries!,'2026-12-21').carried,31);
  f.approve(f.record(order));
  assert.equal(f.summary().stock.eggs,1);
});

test('an active manager assigned by email retains custody under the confirmed login ID', () => {
  const f = milkSales();
  delete f.read().members[0].authUserId;
  const saleId = f.record({...f.order,amount:2000,...cash});
  f.approve(saleId);
  assert.equal(f.alerts(director).length,0);
  assert.throws(() => f.act(director,'recover',{holderId:manager.id,method:'cash',amount:2000,reference:'RX',note:'Evidence'}));
  const id = f.record({kind:'reversal',saleId,note:'Stock returned',stockVerified:true,reference:'RF-70',directorRefund:0,holderId:manager.id});
  f.decide(id);
  assert.equal(f.summary().held,0);
});

test('suspension shows only the selected manager’s proceeds, reservations and unconfirmed receipts', () => {
  const f = milkSales();
  const saleId = f.record({...f.order,quantity:8,amount:11000,...cash});
  f.approve(saleId);
  f.record({kind:'payment',saleId,amount:5000,...cash,reference:'RC-2'});
  const handover = f.act(manager,'handover',{method:'cash',amount:3000,reference:'HAND-01'});
  const messages = () => suspensionWarnings(f.read(),f.read().members[0]).map(w=>w.detail).join(' ');
  assert.match(messages(),/11,000.*includes UGX 3,000 pending handover/);
  assert.match(messages(),/5,000.*RC-2/);
  assert.deepEqual(suspensionWarnings(f.read(),f.read().members[1]),[]);
  f.decide(handover);
  assert.match(messages(),/proceeds held.*8,000/);
  assert.doesNotMatch(messages(),/pending handover/);
});

test('inactive manager funds require evidenced director recovery and reassignment leaves receipts pending', () => {
  const f = milkSales();
  const saleId = f.record({...f.order,quantity:8,amount:11000,...cash});
  f.approve(saleId);
  const id = f.record({kind:'payment',saleId,amount:5000,...cash,reference:'RC-2'});
  const recovery = {holderId:manager.id,method:'cash',amount:11000,reference:'RV-10',note:'Signed return'};
  const resolve = {id,decision:'reassign',managerEmail:other.email,note:'Signed handover to replacement'};
  assert.throws(() => f.act(director,'recover',recovery));
  f.read().members[0].active = false;
  assert.equal(f.alerts(director).find(a=>a.id==='livestock-custody')?.count,2);
  assert.throws(() => f.act(other,'recover',recovery));
  assert.throws(() => f.act(director,'recover',{...recovery,amount:11001}));
  assert.throws(() => f.act(director,'recover',{...recovery,note:''}));
  f.act(director,'recover',recovery);
  assert.equal(f.summary().held,0);
  assert.equal(f.summary().handedOver,11000);
  assert.throws(() => f.act(director,'recover',recovery));
  assert.throws(() => f.approve(id,other));
  assert.throws(() => f.act(director,'resolve',{...resolve,note:''}));
  f.act(director,'resolve',resolve);
  assert.equal(f.summary().awaiting,5000);
  assert.throws(() => f.approve(id));
  f.approve(id,other);
  assert.equal(f.summary().holders.get(other.id)?.held,5000);
  assert.equal(f.alerts(director).length,0);
  assert.equal(f.read().livestockEntries!.find(e=>e.id===id)?.recordedBy,clerk.id);
});

test('egg intervals for one batch can be submitted together and approved in any order', () => {
  const f = farm();
  const animalId = f.record({ ...batch, source: 'opening', count: 80 });
  f.approve(animalId);
  const collect = (session: string, quantity: number, note = '') =>
    f.record({ kind: 'production', product: 'eggs', session, quantity, note, animalId });
  const curve = () => curveData(f.read().livestockEntries!, 'birds', today, today).rows[0];
  const morningId = collect('morning', 19);
  const afternoonId = collect('afternoon', 11);
  const eveningId = collect('evening', 6);
  assert.equal(curve().values[animalId], null);
  assert.equal(f.summary().stock.eggs, 0);
  assert.throws(() => collect('morning', 20), /already/);
  assert.throws(() => collect('daily', 36), /already/);
  assert.throws(() => collect('overnight', 4), /morning/);
  f.approve(afternoonId);
  assert.equal(curve().herd, 11);
  f.approve(morningId);
  assert.equal(curve().values[animalId], 30);
  assert.equal(eggStockThrough(f.read().livestockEntries!, today).trays, 1);
  assert.throws(() => collect('afternoon', 5), /already/);
  f.reject(eveningId);
  assert.throws(() => collect('evening', 0), /zero/);
  f.approve(collect('evening', 5));
  const row = sessionIndex(f.read().livestockEntries!)(today, animalId);
  assert.equal(row.evening?.quantity, 5);
  assert.equal(dayTotal(row, 'birds'), 35);
  assert.equal(curve().herd, 35);
  assert.equal(f.summary().stock.eggs, 35);
  assert.equal(eggStockThrough(f.read().livestockEntries!, today).loose, 5);
});

test('legacy daily eggs, zero intervals and milk retain separate recording rules', () => {
  const f = farm();
  const a = f.record({ ...batch, source: 'opening' });
  f.approve(a);
  const b = f.record({ ...batch, source: 'opening', code: 'P-2' });
  f.approve(b);
  const eggs = { kind: 'production', product: 'eggs', quantity: 3, animalId: a };
  const daily = f.record({ ...eggs, session: 'daily' });
  assert.throws(() => f.record({ ...eggs, session: 'afternoon' }), /already/);
  f.approve(daily);
  assert.throws(() => f.record({ ...eggs, session: 'morning' }), /already/);
  f.approve(f.record({ ...eggs, animalId: b, session: 'afternoon', quantity: 0, note: 'None collected' }));
  const day = curveData(f.read().livestockEntries!, 'birds', today, today).rows[0];
  assert.equal(day.values[b], 0);
  assert.equal(day.herd, 3);
  const cowId = f.record(cow);
  f.approve(cowId);
  assert.throws(() => f.record({ ...production, animalId: cowId, session: 'afternoon' }), /evening/);
});

test('egg sales use whole trays at the exact tray price and leave loose eggs in stock', () => {
  assert.equal(eggLabel(eggCount(0,0)), '0 eggs');
  assert.equal(eggLabel(eggCount(0,1)), '1 egg');
  assert.equal(eggLabel(eggCount(1,0)), '1 tray (30 eggs)');
  assert.equal(eggLabel(65), '2 trays + 5 loose (65 eggs)');
  for (const [trays, loose] of [[0,30], [1.5,0], [0,1.5], [-1,2], [1,-1], [Number.MAX_SAFE_INTEGER,0]])
    assert.throws(() => eggCount(trays, loose));
  const f = farm();
  const animalId = f.record({ ...batch, source: 'opening', count: 80 });
  f.approve(animalId);
  f.approve(f.record({ kind: 'production', product: 'eggs', session: 'daily', animalId, quantity: eggCount(2,5) }));
  assert.equal(f.summary().stock.eggs, 65);
  assert.throws(() => f.act(manager, 'price', { product: 'eggs', effectiveFrom: today, unitPrice: 500 }), /tray/);
  f.act(manager, 'price', { product: 'eggs', effectiveFrom: today, unitPrice: 14000, priceUnit: 'tray' });
  const order = { kind: 'sale', product: 'eggs', ...buyerContact, buyer: 'Market' };
  assert.throws(() => f.record({ ...order, quantity: eggCount(1,4) }), /full trays/);
  f.approve(f.record({ ...order, quantity: eggCount(2,0) }));
  assert.equal(f.summary().sold, 28000);
  assert.equal(f.summary().sales[0].sale.priceUnit, 'tray');
  assert.equal(f.summary().stock.eggs, 5);
  assert.throws(() => f.record({ ...order, quantity: 30 }), /stock/);
  f.approve(f.record({ kind: 'loss', product: 'eggs', quantity: eggCount(0,2), note: 'Broken' }));
  assert.equal(f.summary().stock.eggs, 3);
});

test('approved loose collections pool across batches and weeks without a second opening count', () => {
  const f = farm();
  const register = (code: string) => {
    const id = f.record({ ...batch, code, source: 'opening', count: 50, date: '2026-12-10' });
    f.approve(id);
    return id;
  };
  const a = register('A'), b = register('B');
  const collect = (animalId: string, date: string, quantity: number) =>
    f.record({ kind: 'production', product: 'eggs', session: 'daily', animalId, date, quantity });
  const stock = (day: string) => eggStockThrough(f.read().livestockEntries!, day);
  f.approve(collect(a, '2026-12-12', 12));
  const late = collect(b, '2026-12-13', 7);
  f.approve(collect(a, '2026-12-14', 11));
  assert.equal(stock('2026-12-14').stock, 23);
  f.approve(late);
  assert.equal(stock('2026-12-13').loose, 19);
  const monday = stock('2026-12-14');
  assert.equal(monday.carried, 19);
  assert.equal(monday.collected, 11);
  assert.equal(monday.trays, 1);
  assert.equal(monday.loose, 0);
  f.approve(collect(b, '2026-12-14', 22));
  f.approve(collect(a, '2026-12-15', 13));
  f.reject(collect(b, '2026-12-15', 29));
  assert.equal(stock('2026-12-15').trays, 2);
  assert.equal(stock('2026-12-15').loose, 5);
  f.approve(f.record({ kind: 'use', product: 'eggs', quantity: 2, note: 'Kitchen' }));
  f.approve(f.record({ kind: 'loss', product: 'eggs', quantity: 1, note: 'Broken' }));
  assert.equal(stock(today).stock, f.summary().stock.eggs);
  const next = stock('2026-12-28');
  assert.equal(next.carried, 62);
  assert.equal(next.loose, 2);
  assert.equal(next.collected, 0);
  assert.equal(next.opening, 0);
});

test('legacy egg prices convert once for new sales and past partial sales retain their totals', () => {
  const f = farm();
  f.approve(f.record({ kind: 'opening', product: 'eggs', quantity: 70 }));
  const state = f.read();
  state.livestockPrices = [{ id: 'old', product: 'eggs', unitPrice: 500, effectiveFrom: today, sequence: 1,
    recordedAt: today, recordedBy: manager.id, recordedName: manager.name, note: '' }];
  state.livestockEntries!.push({ ...state.livestockEntries![0], id: 'old-sale', kind: 'sale', buyer: 'Store',
    quantity: 4, unitPrice: 500, priceId: 'old', total: 2000 });
  f.approve(f.record({ kind: 'sale', product: 'eggs', quantity: 60, ...buyerContact, buyer: 'Market' }));
  assert.deepEqual(f.summary().sales.map(s => s.sale.total), [2000, 30000]);
  assert.equal(f.summary().stock.eggs, 6);
  assert.equal(f.read().livestockPrices![0].unitPrice, 500);
  assert.equal(f.summary().sales[0].sale.unitPrice, 500);
  assert.equal(f.summary().sales[1].sale.unitPrice, 15000);
});
function morning(f: ReturnType<typeof farm>) {
  f.act(manager, 'price', { product: 'milk', effectiveFrom: today, unitPrice: 2000 });
  const animalId = f.record(cow);
  f.approve(animalId);
  f.approve(f.record({ ...production, animalId, session:'morning' }));
}
const sale = { kind: 'sale', product: 'milk', quantity: 3.125, unitPrice: 2000, ...buyerContact, buyer: 'Shop', amount: 4000, ...cash };

test('fresh book reserves one page per new sale including pending and void pages, and tracks copies by confirmed amount', () => {
  const f = milkSales();
  const saved = f.record({...f.order,receiptSerial:87654});
  const pages = () => receiptBook(f.read(),'numbered');
  assert.equal(pages()[0].stamp,'Pending');
  assert.equal(pages()[0].receiptSerial,1);
  const print = {type:'receipt.print', payload:{id:saved,receiptSerial:1,received:0}};
  assert.throws(()=>applyAction(f.read(),print,clerk), /cannot be printed/);
  f.reject(saved);
  assert.equal(pages()[0].stamp,'Void');
  const id = f.record(f.order);
  f.approve(id);
  assert.deepEqual(pages().map(p=>p.receiptSerial),[2,1]);
  const action = {...print,payload:{id,receiptSerial:2,received:0}};
  const copy = applyAction(f.read(),action,director);
  assert.equal(wasPrinted(copy,pages()[0].sale,0),true);
  assert.equal(wasPrinted(copy,pages()[0].sale,6000),false);
  assert.deepEqual(copy.livestockEntries,f.read().livestockEntries);
  assert.equal(nextReceiptSerial(copy),3);
  assert.equal(pageNumber(1),'00001');
  assert.equal(pageLabel(99999),'Book 1 / 99999');
  assert.equal(pageLabel(100000),'Book 2 / 00001');
  assert.equal(shillingsInWords(1500000),'One million five hundred thousand Uganda shillings only');
  assert.equal(shillingsInWords(1021),'One thousand and twenty-one Uganda shillings only');
});

test('receipt book combines crop and approved livestock sales once, with the same amounts as printed copies', () => {
  const f = milkSales();
  const id = f.record({...f.order,...cash,amount:3000});
  assert.equal(receiptBook(f.read()).length,0);
  f.approve(id);
  f.record({...cash,reference:'PAY-2',kind:'payment',amount:1500,saleId:id});
  f.reject(f.record(f.order));
  const state = f.read();
  const crop = {buyer:'Sample trader',product:'Grade A',quantity:2,unit:'kg',price:1000,total:2000};
  state.sales = [
    {...crop,id:'sale_coffee',crop:'coffee',date:'2026-12-18',reference:'C-9',received:2000},
    {...crop,id:'sale_hass',crop:'hass',date:'2026-12-19',reference:'H-8',received:0},
    {...crop,id:'sale_tea',crop:'tea',date:'2026-12-17',reference:'T-5',received:500},
  ];
  const before = structuredClone(state);
  const book = receiptBook(state);
  assert.deepEqual(book.map(r => r.product),['milk','hass','coffee','tea']);
  assert.equal(book[0].received,3000);
  assert.equal(book[0].balance,3000);
  assert.equal(book[0].pending,1500);
  for (const {sale,product,...summary} of book) {
    const {payments,...printed} = salesDocument(state,sale);
    assert.deepEqual(summary,printed);
  }
  const find = (change:Partial<BookFilter>) => filterReceiptBook(book,{product:'all',status:'all',query:'',from:'',to:'',...change});
  assert.deepEqual(find({status:'Unpaid'}),[book[1]]);
  assert.deepEqual(find({product:'coffee',status:'Paid in full'}),[book[2]]);
  assert.deepEqual(find({query:'0700000001'}),[book[0]]);
  assert.deepEqual(find({query:'c-9'}),[book[2]]);
  assert.deepEqual(find({query:book[3].reference}),[book[3]]);
  assert.deepEqual(find({from:'2026-12-18',to:'2026-12-19'}),[book[1],book[2]]);
  assert.deepEqual(state,before);
});

test('livestock invoices keep the buyer details from the sale through payment and reprinting', () => {
  const f = milkSales();
  for (const buyerPhone of [undefined, '  ', 'abc', '123', '+256 70X 000 001', '1'.repeat(16)]) {
    assert.throws(() => f.record({...f.order,buyerPhone}), /phone number/i);
  }
  for (const buyerAddress of [undefined, '  ', 'x'.repeat(201)]) {
    assert.throws(() => f.record({...f.order,buyerAddress}), /buyer address/i);
  }
  assert.equal(f.summary().reserved.milk,0);
  const saleId = f.record({...f.order,buyerPhone:'  +256 700 000 001  ',buyerAddress:'  Market Road, Fort Portal  '});
  f.approve(saleId);
  const document = () => salesDocument(f.read(), f.read().livestockEntries!.find(e => e.id === saleId)!);
  assert.equal(document().documentType,'Sales invoice');
  assert.equal(document().buyerPhone,'+256 700 000 001');
  assert.equal(document().buyerAddress,buyerContact.buyerAddress);
  f.approve(f.record({kind:'payment',saleId,amount:6000,...cash,buyerPhone:'0700000002',buyerAddress:'Other address'}));
  assert.equal(document().documentType,'Sales receipt');
  assert.equal(document().buyerPhone,'+256 700 000 001');
  assert.equal(document().buyerAddress,buyerContact.buyerAddress);
  const legacy = {...f.read().livestockEntries!.find(e => e.id === saleId)!,buyerPhone:undefined,buyerAddress:undefined};
  const reprint = salesDocument(f.read(),legacy);
  assert.equal(reprint.buyer,f.order.buyer);
  assert.equal(reprint.buyerPhone,undefined);
  assert.equal(reprint.buyerAddress,undefined);
  assert.equal(reprint.received,6000);
});

test('pending stock is reserved once and confirmed receipts exclude pending and rejected payments', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  const entries = () => f.read().livestockEntries!;
  const document = () => salesDocument(f.read(), entries().find(e => e.id === id)!);
  assert.throws(document, /approved/);
  assert.equal(f.summary().stock.milk, 4.125);
  assert.equal(f.summary().reserved.milk, 3.125);
  assert.equal(f.summary().available.milk, 1);
  assert.equal(availableForSale(entries(), 'milk', today), 1);
  f.approve(id);
  assert.equal(f.summary().reserved.milk, 0);
  assert.equal(f.summary().soldQuantity.milk, 3.125);
  assert.equal(f.summary().available.milk, 1);
  const first = document();
  assert.equal(first.status, 'Part paid');
  assert.equal(first.received, 4000);
  assert.equal(first.balance, 2250);
  const payment = { kind:'payment', saleId:id, amount:2250, ...cash, reference:'RC-13' };
  const p = f.record(payment);
  assert.equal(document().pending, 2250);
  assert.equal(document().balance, 2250);
  assert.equal(document().payments.length, 1);
  f.reject(p);
  assert.equal(document().pending, 0);
  f.approve(f.record(payment));
  const before = structuredClone(f.read());
  assert.equal(document().reference, first.reference);
  assert.equal(document().status, 'Paid in full');
  assert.equal(document().balance, 0);
  assert.deepEqual(document().payments.map(p => p.reference), ['RC-12','RC-13']);
  assert.equal(f.summary().available.milk, 1);
  assert.deepEqual(f.read(), before);
});

test('credit sales deduct whole trays at sale once, with no proof of payment until receipt', () => {
  const f = farm();
  f.approve(f.record({kind:'opening', date:'2026-12-18', product:'eggs', quantity:65}));
  f.act(manager,'price',{product:'eggs', effectiveFrom:today, priceUnit:'tray', unitPrice:14000});
  const sale = { kind:'sale', product:'eggs', quantity:60, ...buyerContact, buyer:'Shop' };
  const rejected = f.record(sale);
  assert.equal(availableForSale(f.read().livestockEntries!, 'eggs', '2026-12-19'), 5);
  f.reject(rejected);
  assert.equal(f.summary().available.eggs, 65);
  const id = f.record(sale);
  f.approve(id);
  const invoice = salesDocument(f.read(), f.read().livestockEntries!.find(e=>e.id===id)!);
  assert.equal(invoice.documentType, 'Sales invoice');
  assert.equal(invoice.quantity, 2);
  assert.equal(invoice.unit, 'tray');
  assert.equal(invoice.balance, 28000);
  assert.equal(f.summary().stock.eggs, 5);
  assert.throws(() => f.record({ ...sale, quantity:30 }), /stock/);
});

test('sale picker removes reserved tags and reduces batch counts until rejection or approval', () => {
  const f = farm();
  const tag = f.record(cow);
  f.approve(tag);
  const flock = f.record({ ...batch, source:'opening' });
  f.approve(flock);
  for (const product of ['birds','cattle']) f.act(manager,'price',{product, effectiveFrom:today,unitPrice:10000});
  const available = (species:'birds'|'cattle') => saleAnimals(f.read().livestockEntries!, species, today);
  const id = f.record({kind:'sale',product:'cattle',animalId:tag,quantity:1,...buyerContact, buyer:'Buyer'});
  assert.equal(available('cattle').length, 0);
  f.reject(id);
  assert.equal(available('cattle').length, 1);
  const birdSale = f.record({kind:'sale',product:'birds',animalId:flock,quantity:4,...buyerContact, buyer:'Buyer'});
  assert.equal(available('birds')[0].count,2);
  f.approve(birdSale);
  assert.equal(available('birds')[0].count,2);
  assert.equal(f.summary().available.birds,2);
});

test('manager alone publishes prices, and the server locks each sale to the applicable version', () => {
  const f = farm();
  const price = { product: 'eggs', effectiveFrom: '2026-12-19', unitPrice: 15000, priceUnit: 'tray' };
  const order = { kind: 'sale', product: 'eggs', ...buyerContact, buyer: 'Market', quantity: 90, date: '2026-12-19' };
  f.approve(f.record({ kind: 'opening', product: 'eggs', quantity: 300, date: '2026-12-17' }));
  for (const role of [clerk, director]) assert.throws(() => f.act(role, 'price', price), /role/);
  for (const change of [{ unitPrice: 0 }, { unitPrice: 1.5 }, { unitPrice: null }, { product: 'tea' },
    { effectiveFrom: '2026-02-30' }, { animalId: 'not-a-batch' }])
    assert.throws(() => f.act(manager, 'price', { ...price, ...change }));
  assert.throws(() => f.record(order), /manager/);
  const first = f.act(manager, 'price', price);
  assert.throws(() => f.act(manager, 'price', price), /already/);
  assert.throws(() => f.record({ ...order, date: '2026-12-18' }), /manager/);
  assert.throws(() => f.record({ ...order, unitPrice: 1 }), /match/);
  const original = f.record(order);
  f.act(manager, 'price', { ...price, effectiveFrom: '2026-12-21', unitPrice: 18000 });
  const updated = f.act(manager, 'price', { ...price, unitPrice: 15500 });
  assert.throws(() => f.record({ ...order, priceId: first }), /match/);
  f.approve(original);
  f.approve(f.record({ ...order, date: today, priceId: updated }));
  const sales = f.summary().sales;
  assert.deepEqual(sales.map(s => s.sale.total), [45000, 46500]);
  assert.deepEqual(sales.map(s => s.sale.priceId), [first, updated]);
  assert.equal(sellingPrice(f.read().livestockPrices!.slice().reverse(), 'eggs', today)?.unitPrice, 15500);
  assert.equal(sellingPrice(f.read().livestockPrices, 'eggs', '2026-12-21')?.unitPrice, 18000);
  assert.equal(f.read().livestockPrices![0].recordedBy, manager.id);
});

test('a specific animal price takes priority until the manager restores the product price', () => {
  const f = farm();
  const animalId = f.record(cow);
  f.approve(animalId);
  const base = { product: 'cattle', effectiveFrom: today, unitPrice: 700000 };
  const standard = f.act(manager, 'price', base);
  const offer = { ...base, animalId, unitPrice: 900000 };
  assert.throws(() => f.act(manager, 'price', { ...offer, product: 'birds' }));
  const special = f.act(manager, 'price', offer);
  const order = { kind: 'sale', product: 'cattle', animalId, quantity: 1, ...buyerContact, buyer: 'Market' };
  assert.throws(() => f.record({ ...order, unitPrice: base.unitPrice }), /match/);
  const first = f.record(order);
  assert.equal(f.read().livestockEntries!.at(-1)?.priceId, special);
  f.reject(first);
  f.act(manager, 'price', { ...offer, unitPrice: null });
  f.approve(f.record(order));
  assert.equal(f.summary().sold, base.unitPrice);
  assert.equal(f.summary().sales[0].sale.priceId, standard);
});

test('livestock rolls over by source day while keeping current reviews separate', () => {
  const f=farm();
  const id=f.record(cow);
  const sunday=new Date('2026-12-20T23:59:59+03:00'), monday=new Date('2026-12-21T00:00:00+03:00');
  const item=buildAttention(f.read(),manager,sunday).find(i=>i.id==='livestock-review')!;
  assert.equal(attentionVisible(item,monday.getTime()),false);
  assert.equal(previousWeekDrafts(f.read(),manager,sunday).length,0);
  assert.equal(buildAttention(f.read(),manager,monday).some(i=>i.id==='livestock-review'),false);
  for (const actor of [clerk,manager,director]) {
    const drafts=previousWeekDrafts(f.read(),actor,monday);
    assert.equal(drafts.length,1);
    assert.equal(drafts[0].view,'livestock');
    assert.deepEqual(drafts[0].target,{weekStart:'2026-12-14',date:today,recordId:id});
  }
  const mixed=structuredClone(f.read());
  mixed.livestockEntries!.push({...mixed.livestockEntries![0],id:'this-week',date:'2026-12-21'});
  assert.equal(buildAttention(mixed,manager,monday).find(i=>i.id==='livestock-review')?.count,1);
  assert.equal(previousWeekDrafts(mixed,manager,monday).length,1);
  f.approve(id);
  assert.equal(previousWeekDrafts(f.read(),manager,monday).length,0);
  const rejected=f.record({...batch,source:'opening'});
  f.reject(rejected);
  assert.equal(previousWeekDrafts(f.read(),manager,monday).length,0);
});

test('farm approvals and sale approvals open their own registers even when pending together',()=>{
  const f=farm();
  morning(f);
  const saleId=f.record(sale);
  const farmId=f.record({...cow,code:'UG-OTHER'});
  const alerts=f.alerts(manager);
  assert.equal(alerts.length,2);
  const financial=alerts.find(item=>item.view==='production')!;
  assert.equal(financial.target?.productionTab,'Livestock sales');
  assert.deepEqual(financial.recordIds,[saleId]);
  assert.deepEqual(alerts.find(item=>item.view==='livestock')?.recordIds,[farmId]);
  const drafts=previousWeekDrafts(f.read(),manager,new Date('2026-12-21T09:00:00+03:00'));
  assert.equal(drafts.find(item=>item.sourceId===saleId)?.view,'production');
  assert.equal(drafts.find(item=>item.sourceId===farmId)?.view,'livestock');
});

test('an earlier livestock handover retains the director review and reserved proceeds',()=>{
  const f=farm();
  morning(f);
  f.approve(f.record(sale));
  const id=f.act(manager,'handover',{amount:3000, method:'cash', reference:'HAND-01'});
  const monday=new Date('2026-12-21T00:00:00+03:00');
  const draft=previousWeekDrafts(f.read(),director,monday).find(d=>d.sourceId===id)!;
  assert.equal(draft.target.recordId,id);
  assert.equal(draft.amount,3000);
  assert.equal(draft.view,'production');
  const handover = f.alerts(director).find(a=>a.id==='livestock-handovers')!;
  assert.equal(handover.view,'production');
  assert.equal(handover.target?.productionTab,'Handovers');
  assert.equal(handover.target?.recordId,id);
  assert.equal(buildAttention(f.read(),director,monday).some(i=>i.id==='livestock-handovers'),false);
  assert.equal(f.summary().pendingHandover,3000);
  f.act(director,'receive',{id,decision:'approve'});
  assert.equal(previousWeekDrafts(f.read(),director,monday).length,0);
  assert.equal(f.summary().handedOver,3000);
});

test('only the named manager can acknowledge sales and buyer payments, including on Sunday', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  assert.equal(f.summary().held, 0);
  assert.equal(f.summary().awaiting, 4000);
  const saleAlert = f.alerts(manager).find(a=>a.id==='livestock-sales')!;
  assert.equal(saleAlert.view,'production');
  assert.equal(saleAlert.target?.productionTab,'Livestock sales');
  assert.equal(f.alerts(manager).length, 1);
  assert.equal(f.alerts(other).length, 0);
  assert.throws(() => f.approve(id,other));
  assert.throws(() => f.approve(id,director));
  assert.throws(() => f.approve(id,clerk));
  f.approve(id);
  assert.throws(() => f.approve(id), /no longer/);
  assert.equal(f.summary().stock.milk, 1);
  assert.equal(f.summary().sold, 6250);
  assert.equal(f.summary().due, 2250);
  assert.equal(f.summary().held, 4000);
  const pay = { ...cash, kind: 'payment', saleId: id, amount: 2250, method: 'mobile' };
  assert.throws(() => f.record({ ...pay, reference: 'rc 12' }), /unique/);
  assert.throws(() => f.record({ ...pay, amount: 2251, reference: 'M2' }), /exceeds/);
  assert.throws(() => f.record({ ...pay, reference: 'M2', date: '2026-12-19' }), /precede/);
  const receipt = f.record({ ...pay, reference: 'M2' });
  assert.ok(transferReferenceUsed(f.read(), 'm-2'));
  assert.equal(f.summary().due, 0);
  assert.equal(f.summary().awaiting, 2250);
  assert.throws(() => f.record({ ...pay, reference: 'M3' }), /exceeds/);
  f.reject(receipt);
  assert.equal(f.summary().due, 2250);
  f.approve(f.record({ ...pay, reference: 'M2' }));
  assert.equal(f.summary().held, 6250);
  assert.equal(f.summary().stock.milk, 1);
  assert.equal(f.summary().awaiting, 0);
  assert.deepEqual(f.read().cash, []);
  assert.deepEqual(f.read().weeks, []);
  assert.deepEqual(f.read().sales, []);
});

test('handover reserves only the recording manager’s confirmed proceeds until director acknowledgement', () => {
  const f = farm();
  morning(f);
  const id = f.record(sale);
  const transfer = { amount: 3000, method: 'cash', reference: 'H1' };
  assert.throws(() => f.act(manager,'handover',transfer), /exceeds/);
  f.approve(id);
  assert.throws(() => f.act(other,'handover',transfer), /exceeds/);
  assert.throws(() => f.act(manager,'handover',{ ...transfer, date: '2026-12-19' }), /exceeds/);
  const handover = f.act(manager,'handover',transfer);
  assert.throws(() => f.act(manager,'handover',{ ...transfer, reference: 'H2' }), /exceeds/);
  assert.equal(f.alerts(director).length, 1);
  assert.equal(f.summary().held, 4000);
  assert.equal(f.summary().holders.get(manager.id)?.pending, 3000);
  assert.throws(() => f.approve(handover, other));
  f.act(director,'receive',{ id: handover, decision: 'reject', reason: 'Not received' });
  assert.equal(f.summary().pendingHandover, 0);
  const second = f.act(manager,'handover',transfer);
  f.act(director,'receive',{ id: second, decision: 'approve' });
  assert.equal(f.alerts(director).length, 0);
  assert.equal(f.summary().held, 1000);
  assert.equal(f.summary().handedOver, 3000);
  assert.equal(f.summary().due, 2250);
});

test('approvals reserve stock, reject fractional animals and protect past daily balances', () => {
  const f = farm();
  const birds = { kind: 'opening', product: 'birds', quantity: 4, date: '2026-12-18' };
  assert.throws(() => f.record({ ...birds, quantity: 1.5 }));
  assert.throws(() => f.record({ ...birds, kind: 'production' }));
  assert.throws(() => f.act(manager, 'record', birds));
  assert.throws(() => f.act(clerk, 'record', { kind: 'handover' }));
  const first = f.record(birds);
  assert.throws(() => f.approve(first, { ...clerk, roles: ['clerk','manager'] }));
  assert.throws(() => f.record(birds));
  f.approve(first);
  const sell = { ...birds, kind: 'sale', date: '2026-12-19', ...buyerContact, buyer: 'Buyer', unitPrice: 12000 };
  f.act(manager, 'price', { product: 'birds', effectiveFrom: sell.date, unitPrice: sell.unitPrice });
  const pending = f.record(sell);
  assert.throws(() => f.record(sell), /stock/);
  f.reject(pending);
  f.approve(f.record(sell));
  assert.equal(f.summary().stock.birds, 0);
  assert.equal(f.summary().due, 48000);
  f.approve(f.record({ kind: 'addition', product: 'birds', quantity: 6, note: 'New chicks' }));
  assert.throws(() => f.record({ ...birds, kind: 'loss', quantity: 1, note: 'Death' }), /stock/);
  const animalId = f.record(batch);
  f.approve(animalId);
  f.approve(f.record({ kind: 'production', product: 'eggs', quantity: 42, note: 'Includes delayed collection', animalId }));
  f.approve(f.record({ kind: 'use', product: 'eggs', quantity: 6, note: 'Staff meals' }));
  assert.equal(f.summary().stock.eggs, 36);
  assert.throws(() => f.record({ ...production, date: '2026-12-21' }), /future/);
});

test('existing opening stock can be tagged exactly once without double counting', () => {
  const f = farm();
  f.approve(f.record({kind:'opening',product:'cattle',quantity:2}));
  const id = f.record({...cow,source:'existing'});
  assert.throws(() => f.record({...cow,code:' ug-001 '}), /already/);
  assert.throws(() => f.record({...cow,code:''}));
  assert.throws(() => f.record({...cow,code:'UG-2',count:2}));
  assert.throws(() => f.record({...cow,code:'UG-2',sex:'Male'}));
  assert.throws(() => f.record({...production,animalId:id,session:'morning'}));
  f.approve(id);
  const second = f.record({...cow,name:'',code:'UG-2',stage:'maleCalf',source:'existing'});
  assert.equal(unassigned(f.read().livestockEntries!, 'cattle'),0);
  assert.throws(() => f.record({...cow,code:'UG-3',source:'existing'}), /unassigned/);
  assert.throws(() => f.record({kind:'loss',quantity:1,product:'cattle',note:'Death'}), /unassigned/);
  f.approve(second);
  assert.equal(f.summary().stock.cattle,2);
  assert.throws(() => f.record({...production,animalId:second,session:'morning'}),/milking/);
  assert.throws(() => f.record({kind:'change',animalId:second,stage:'milking',note:'Wrong sex'}));
  const exit = {kind:'sale',animalId:second,quantity:1,product:'cattle',unitPrice:500000,...buyerContact, buyer:'Buyer'};
  f.act(manager, 'price', { product: 'cattle', effectiveFrom: today, unitPrice: exit.unitPrice });
  const saleId = f.record(exit);
  assert.throws(() => f.record(exit));
  f.approve(saleId);
  assert.equal(f.summary().stock.cattle,1);
  assert.equal(animalRegister(f.read().livestockEntries!).find(a => a.id === second)?.count,0);
});

test('approved sessions add stock exactly once and curves preserve missing, zero, and dry periods', () => {
  const f = farm();
  const date = '2026-12-17';
  const animalId = f.record({...cow,date});
  f.approve(animalId);
  const am = {...production,animalId,session:'morning',date};
  const pm = {...am,session:'evening',quantity:0};
  assert.throws(() => f.record({...am,session:'night'}));
  assert.throws(() => f.record(production));
  const first = f.record(am);
  assert.throws(() => f.record(am));
  f.approve(first);
  assert.throws(() => f.record(am));
  assert.throws(() => f.record(pm),/zero/);
  const curves = () => curveData(f.read().livestockEntries!,'cattle',date,today).rows;
  const approved = () => curveData(f.read().livestockEntries!,'cattle',date,today).periodTotals.get(animalId);
  assert.equal(curves()[0].values[animalId], null);
  assert.deepEqual(approved(),{quantity:4.125,partialDays:1});
  assert.equal(f.summary().stock.milk,4.125);
  const mistake = f.record({...pm,quantity:25});
  assert.equal(curves()[0].herd,null);
  assert.deepEqual(approved(),{quantity:4.125,partialDays:1});
  f.reject(mistake);
  f.approve(f.record({...pm,note:'No milk'}));
  assert.equal(curves()[0].herd,4.125);
  assert.deepEqual(approved(),{quantity:4.125,partialDays:0});
  assert.throws(() => f.record({kind:'change',animalId,date,stage:'dry',note:'Dry period'}));
  f.approve(f.record({kind:'change',animalId,date:'2026-12-18',stage:'dry',note:'Dry period'}));
  assert.throws(() => f.record({...am,date:'2026-12-19'}));
  f.approve(f.record({kind:'change',animalId,stage:'milking',note:'Resumed'}));
  for (const session of ['morning','evening']) f.approve(f.record({...pm,session,date:today,note:'No milk'}));
  assert.deepEqual(curves().map(r => r.herd),[4.125,null,null,0]);
  assert.equal(trend([4.125,null,null,0]).delta,null);
  assert.equal(trend([10,10,10,10,10,10,10,8]).falling,true);
  assert.equal(trend([5,5.25]).delta,0.25);
  assert.throws(() => f.record({kind:'loss',quantity:1,product:'cattle',animalId,date:'2026-12-19',note:'Death'}));
});

test('calendar ages include completed months, leap birthdays and remaining days', () => {
  assert.equal(animalAge(today,today),'0 days');
  assert.equal(animalAge('2026-12-19',today),'1 day');
  assert.equal(animalAge('2025-11-19',today),'1 year 1 month 1 day');
  assert.equal(animalAge('2026-01-31','2026-02-28'),'1 month');
  assert.equal(animalAge('2026-01-31','2026-03-01'),'1 month 1 day');
  assert.equal(animalAge('2024-02-29','2025-02-28'),'1 year');
  assert.equal(animalAge('2024-02-29','2028-02-29'),'4 years');
  assert.equal(animalAge('2026-02-29',today),undefined);
  assert.equal(animalAge('2026-12-21',today),undefined);
});

test('farm births need a valid date and keep ageing from birth until approved departure', () => {
  const f = farm();
  const calf = {...cow,source:'birth',stage:'femaleCalf',date:'2026-12-18'};
  assert.throws(() => f.record({...calf,age:'1 month'}), /date of birth/);
  assert.throws(() => f.record({...batch,source:'birth'}), /hatch date/);
  assert.throws(() => f.record({...calf,born:'2026-12-19'}), /birth or hatch/);
  assert.throws(() => f.record({...calf,born:'2026-02-29'}), /birth or hatch/);
  const animalId = f.record({...calf,born:'2026-11-16',age:'2 years'});
  const profiles = () => animalRegister(f.read().livestockEntries!);
  assert.equal(profiles().length,0);
  f.approve(animalId);
  const active = profiles()[0];
  assert.equal(active.age,'');
  assert.equal(animalAgeLabel(active,today),'1 month 4 days');
  assert.equal(animalAgeLabel(active,'2026-12-21'),'1 month 5 days');
  assert.equal(animalAgeLabel({...active,born:''},today),'At least 2 days');
  assert.equal(animalAgeLabel({...active,source:'opening',born:'',age:'3 weeks'},today),'3 weeks (estimated at registration)');
  const loss = f.record({kind:'loss',animalId,product:'cattle',quantity:1,date:'2026-12-19',note:'Death'});
  assert.equal(profiles()[0].closedOn,undefined);
  f.approve(loss);
  assert.equal(profiles()[0].closedOn,'2026-12-19');
  assert.equal(animalAgeLabel(profiles()[0],today),'1 month 3 days');
});

test('splitting a poultry batch preserves stock and permits production only from layers', () => {
  const f = farm();
  const id = f.record({...batch,source:'birth',stage:'chick',sex:'Unknown',born:'2026-07-19'});
  f.approve(id);
  const next = {kind:'change',animalId:id,stage:'layer',count:4,note:'Started laying',code:'LAY-01'};
  assert.throws(() => f.record({...next,count:7}));
  const child = f.record(next);
  assert.throws(() => f.record(next));
  f.approve(child);
  assert.equal(f.summary().stock.birds,6);
  const birds = animalRegister(f.read().livestockEntries!);
  assert.equal(birds.find(b => b.id === id)?.count,2);
  assert.equal(birds.find(b => b.id === child)?.count,4);
  assert.deepEqual(birds.map(b => animalAgeLabel(b,today)),['5 months 1 day','5 months 1 day']);
  const eggs = {kind:'production',product:'eggs',quantity:3,animalId:child};
  assert.throws(() => f.record({...eggs,animalId:id}));
  f.approve(f.record(eggs));
  assert.throws(() => f.record(eggs));
  assert.equal(curveData(f.read().livestockEntries!,'birds',today,today).rows[0].herd,3);
  f.approve(f.record({kind:'health',animalId:child,note:'Vaccination recorded'}));
  assert.equal(f.summary().stock.eggs,3);
});

test('a pending flock loss cannot also be allocated to a later batch split', () => {
  const f = farm();
  const date = '2026-12-19';
  const animalId = f.record({...batch,stage:'chick',sex:'Unknown',source:'birth',date,born:date});
  f.approve(animalId);
  const loss = f.record({kind:'loss',product:'birds',animalId,date,quantity:4,note:'Loss'});
  const change = {kind:'change',animalId,stage:'pullet',count:4,code:'P-02',note:'Growing'};
  assert.throws(() => f.record(change), /pending/);
  f.approve(loss);
  assert.throws(() => f.record(change), /exceeds/);
});
