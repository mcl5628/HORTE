import { stockEntries } from './livestock-ledger';
import type { LivestockEntry } from './livestock';
import { addDays } from './format';

export const cattleStages = {
  milking: 'Milking cow', dry: 'Dry cow', heifer: 'Heifer', femaleCalf: 'Female calf',
  maleCalf: 'Male calf', bull: 'Bull', steer: 'Steer',
};
export const birdStages = {
  layer: 'Laying hens', resting: 'Non-laying hens', pullet: 'Pullets',
  chick: 'Chicks', rooster: 'Roosters', broiler: 'Broilers',
};
export const stages = { ...cattleStages, ...birdStages };
export type Stage = keyof typeof stages;
export type Species = 'cattle' | 'birds';
export const eggIntervals = ['morning', 'afternoon', 'evening'] as const;
export type EggInterval = typeof eggIntervals[number];
export type Session = EggInterval | 'daily';
export const sessionNames: Record<Session, string> = {
  morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', daily: 'Daily eggs',
};
export type Sex = 'Female' | 'Male' | 'Mixed' | 'Unknown';
export interface AnimalProfile {
  code: string;
  name: string;
  species: Species;
  stage: Stage;
  sex: Sex;
  breed: string;
  born: string;
  age: string;
  source: string;
  count: number;
}
export interface Animal extends AnimalProfile {
  id: string;
  date: string;
  description: string;
  closedOn?: string;
}

// Count whole calendar months from the original birthday. If the day does not
// exist in the target month, its last day is the anniversary (including Feb 29).
export function animalAge(born: string, asOf: string): string | undefined {
  const start = Date.parse(born), end = Date.parse(asOf);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end ||
    new Date(start).toISOString().slice(0,10) !== born || new Date(end).toISOString().slice(0,10) !== asOf) return;
  const [year, month, day] = born.split('-').map(Number);
  const [toYear, toMonth] = asOf.split('-').map(Number);
  let months = (toYear - year) * 12 + toMonth - month;
  const anniversary = (n: number) => {
    const last = new Date(Date.UTC(year, month + n, 0)).getUTCDate();
    return Date.UTC(year, month - 1 + n, Math.min(day, last));
  };
  if (anniversary(months) > end) months--;
  const days = (end - anniversary(months)) / 86400000;
  const unit = (n: number, name: string) => n ? n + ' ' + name + (n === 1 ? '' : 's') : '';
  return [unit(Math.floor(months / 12), 'year'), unit(months % 12, 'month'), unit(days, 'day')]
    .filter(Boolean).join(' ') || '0 days';
}

export function animalAgeLabel(animal: Animal, today: string) {
  const asOf = animal.closedOn || today;
  if (animal.born) return animalAge(animal.born, asOf) ?? 'Unknown';
  // Older profiles could be entered without a birth date. Registration only
  // proves a minimum age, and a clerk's free-text estimate is historical.
  if (animal.source === 'birth') {
    const minimum = animalAge(animal.date, asOf);
    if (minimum && minimum !== '0 days') return 'At least ' + minimum;
  }
  return animal.age ? animal.age + ' (estimated at registration)' : 'Unknown';
}

export function fixedSex(stage: Stage): Sex | undefined {
  if (['chick','broiler'].includes(stage)) return undefined;
  return ['maleCalf','bull','steer','rooster'].includes(stage) ? 'Male' : 'Female';
}
export function animalLabel(p: AnimalProfile) {
  return p.name ? p.code + ' – ' + p.name : p.code;
}
export const exitStock = (e: LivestockEntry) => ['sale','loss','use'].includes(e.kind);
export const productive = (stage: Stage) => stage === 'milking' || stage === 'layer';

export function animalRegister(entries: LivestockEntry[], date = '9999-12-31') {
  const animals = new Map<string, Animal>();
  const approved = stockEntries(entries).filter(e => e.status === 'approved' && e.date <= date);
  for (const e of approved) {
    if (e.profile) animals.set(e.id, { ...e.profile, id: e.id, date: e.date, description: e.note });
  }
  for (const e of approved.filter(e => e.animalId && (e.kind === 'change' || exitStock(e)))
    .sort((a,b) => a.date.localeCompare(b.date))) {
    const a = animals.get(e.animalId!);
    if (!a) continue;
    if (e.profile) a.count -= e.profile.count;
    else if (exitStock(e)) a.count -= e.quantity!;
    else {
      a.stage = e.stage!;
      a.sex = fixedSex(a.stage) || a.sex;
    }
    if (a.count === 0) a.closedOn = e.date;
  }
  return [...animals.values()].sort((a,b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

// Registered stock leaves a sale picker as soon as it is committed, even
// while the manager is still reviewing the outgoing movement.
export function saleAnimals(entries: LivestockEntry[], species: Species, date: string) {
  entries = stockEntries(entries);
  const animals = animalRegister(entries, date).filter(a => a.species === species && a.count > 0);
  const byId = new Map(animals.map(a => [a.id, a]));
  for (const e of entries) {
    if (!e.animalId || e.status === 'rejected' || (e.status === 'approved' && e.date <= date)) continue;
    const animal = byId.get(e.animalId);
    if (!animal) continue;
    if (e.kind === 'change' && e.status === 'pending') animal.count = 0;
    else if (exitStock(e)) animal.count -= e.quantity!;
    else if (e.profile) animal.count -= e.profile.count;
  }
  for (const a of animals) {
    if (a.count > 0 && laterActivity(entries.filter(e => e.animalId === a.id && e.status !== 'rejected'), date)) a.count--;
  }
  return animals.filter(a => a.count > 0);
}

// Existing anonymous headcounts form a separate pool. Assigning a profile
// consumes that pool without adding to physical stock a second time.
export function unassigned(entries: LivestockEntry[], species: Species, date = '9999-12-31') {
  entries = stockEntries(entries);
  let balance = 0;
  for (const e of entries) {
    if (e.product !== species || e.status === 'rejected' || e.date > date || e.animalId) continue;
    if (e.profile) {
      if (!e.quantity) balance -= e.profile.count;
    } else if (exitStock(e)) balance -= e.quantity!;
    else if (e.status === 'approved') balance += e.quantity || 0;
  }
  return balance;
}
function field(value: unknown, label: string, required = false, limit = 100) {
  if (value != null && typeof value !== 'string') throw Error('Invalid ' + label + '.');
  const result = typeof value === 'string' ? value.trim() : '';
  if ((required && !result) || result.length > limit) throw Error('Check ' + label + '.');
  return result;
}
function count(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 1_000_000_000)
    throw Error('Enter a positive whole number of animals.');
  return value;
}
function codeFor(value: unknown, entries: LivestockEntry[], species: Species) {
  const code = field(value, species === 'cattle' ? 'ear tag' : 'batch ID', true, 50).toUpperCase();
  if (entries.some(e => e.profile?.species === species && e.profile.code === code && e.status !== 'rejected'))
    throw Error('That ear tag or batch ID is already registered or awaiting approval.');
  return code;
}
function readStage(value: unknown, species: Species) {
  if (typeof value !== 'string' || !Object.hasOwn(species === 'cattle' ? cattleStages : birdStages, value))
    throw Error('Select a valid animal category.');
  return value as Stage;
}

// A later split consumes the parent batch just like a sale. Keep one animal
// for any dated activity after the last committed withdrawal.
function laterActivity(events: LivestockEntry[], date: string) {
  const last = events.reduce((day, e) => (exitStock(e) || e.profile) && e.date > day ? e.date : day, date);
  return events.some(e => e.date > last);
}

export function ageWarning(from: Stage, to: Stage) {
  const rank = (s: Stage) => ['chick','femaleCalf','maleCalf'].includes(s) ? 0 :
    ['pullet','heifer'].includes(s) ? 1 : 2;
  return rank(to) < rank(from) ? 'Earlier age category (' + stages[from] + ' to ' + stages[to] + '). Verify the correction and explain why.' : '';
}

export function eggWarning(total: number, birds: number) {
  return total > birds ? 'Check the daily count of ' + total + ' eggs from ' + birds + ' layers. Explain any extra collections.' : '';
}

export function prepareAnimal(entries: LivestockEntry[], e: LivestockEntry, p: Record<string,unknown>) {
  if (e.kind === 'register') {
    const species = p.product;
    if (species !== 'cattle' && species !== 'birds') throw Error('Select cattle or poultry.');
    const stage = readStage(p.stage, species);
    const sex = fixedSex(stage) ?? p.sex;
    if (!['Male','Female','Mixed','Unknown'].includes(String(sex)) || typeof sex !== 'string' || (p.sex && p.sex !== sex))
      throw Error('Check the sex for this category.');
    const born = field(p.born, 'birth date');
    if (born && (!/^\d{4}-\d\d-\d\d$/.test(born) || born > e.date || born < '1900-01-01' ||
      !Number.isFinite(Date.parse(born)) || addDays(born,0) !== born)) throw Error('Check the birth or hatch date.');
    const source = field(p.source, 'source', true);
    if (!['existing','opening','birth','purchase','other'].includes(source)) throw Error('Select a registration source.');
    if (source === 'birth' && !born) throw Error(species === 'cattle' ? 'Enter the date of birth.' : 'Enter the hatch date.');
    const size = count(p.count);
    if (species === 'cattle' && size !== 1) throw Error('Register one ear tag at a time.');
    e.product = species;
    e.profile = {
      code: codeFor(p.code, entries, species), species, stage, sex: sex as Sex, born, source, count: size,
      name: field(p.name, 'name'), breed: field(p.breed, 'breed'), age: born ? '' : field(p.age, 'estimated age'),
    };
    if (source !== 'existing') e.quantity = size;
    return;
  }
  const producing = e.kind === 'production';
  const outgoing = exitStock(e) && (e.product === 'cattle' || e.product === 'birds');
  if (!producing && !outgoing && e.kind !== 'health' && e.kind !== 'change') return;
  if (outgoing && (!p.animalId || p.animalId === 'unassigned')) return; // Only the unassigned pool can be used.
  entries = stockEntries(entries);
  const exempt = producing && p.notApplicable === true;
  const animal = animalRegister(entries, e.date).find(a => a.id === p.animalId && (a.count > 0 || exempt));
  if (!animal) throw Error('Choose an approved, active animal or batch for this date.');
  e.animalId = animal.id;
  e.animalLabel = animalLabel(animal);
  if (outgoing && e.product !== animal.species) throw Error('Choose a matching animal or batch.');
  if (producing) {
    const milk = e.product === 'milk';
    if (animal.stage !== (milk ? 'milking' : 'layer')) throw Error('Select a milking cow or laying batch.');
    if (milk && p.session !== 'morning' && p.session !== 'evening') throw Error('Choose morning or evening.');
    // Older clients submitted one daily egg count, sometimes without a session.
    // A daily count covers every interval for that batch and date.
    const session = p.session === undefined ? 'daily' : p.session;
    if (!milk && session !== 'daily' && !eggIntervals.some(interval => interval === session))
      throw Error('Choose morning, afternoon or evening for this egg collection.');
    e.session = session as Session;
    if (exempt) {
      const exit = entries.find(i => i.animalId === animal.id && exitStock(i) && i.date === e.date && i.status === 'approved');
      if (!milk || !exit || animal.count || e.session !== 'evening' || e.quantity !== 0 || !e.note ||
          !entries.some(i => i.animalId === animal.id && i.date === e.date && i.session === 'morning' && i.status === 'approved'))
        throw Error('Explain a missed evening session after an approved morning yield and same-day departure.');
      e.departureId = exit.id;
    }
    if (e.quantity === 0 && !e.note) throw Error('Explain zero production.');
    if (entries.some(item => item.kind === 'production' && item.status !== 'rejected' && item.animalId === animal.id &&
      item.date === e.date && (item.session === e.session || (!milk && (item.session === 'daily' || e.session === 'daily')))))
      throw Error('This production session is already recorded.');
    if (!milk) {
      const total = entries.reduce((n,i) => i.animalId === animal.id && i.date === e.date && i.session && i.status !== 'rejected'
        ? n + i.quantity! : n, e.quantity!);
      e.warning = eggWarning(total, animal.count) || undefined;
      if (e.warning && !e.note) throw Error(e.warning);
    }
  }
  if (e.kind === 'change') {
    const stage = readStage(p.stage, animal.species);
    if (stage === animal.stage) throw Error('Select a different category.');
    const sex = fixedSex(stage);
    if (sex && ['Male','Female'].includes(animal.sex) && sex !== animal.sex) throw Error('Category conflicts with recorded sex.');
    e.stage = stage;
    e.warning = ageWarning(animal.stage, stage) || undefined;
    if (animal.species === 'birds' && p.count !== undefined) {
      const size = count(p.count);
      if (size > animal.count) throw Error('Count exceeds this batch.');
      if (size < animal.count) {
        e.profile = { species:'birds', breed:animal.breed, age:animal.age, born:animal.born,
          code: codeFor(p.code, entries, 'birds'), count: size, stage,
          sex: sex || animal.sex, source: 'split', name: '' };
        e.product = 'birds';
      }
    }
  }
}

// Changes are effective for the whole day. Prevent backdated changes from
// reclassifying a session or removing an animal with later activity.
export function checkAnimals(entries: LivestockEntry[], e: LivestockEntry) {
  entries = stockEntries(entries);
  if (e.departureId && !entries.some(i => i.id === e.departureId)) throw Error('This departure was reversed. Reject the exemption.');
  if (!e.animalId && (e.product === 'birds' || e.product === 'cattle') && (e.profile || exitStock(e))) {
    for (const date of new Set([e.date, ...entries.filter(i => i.product === e.product && i.date > e.date).map(i => i.date)])) {
      if (unassigned(entries, e.product, date) < 0) throw Error('Insufficient unassigned stock. Select a registered animal or batch.');
    }
  }
  if (!e.animalId) return;
  const others = entries.filter(i => i.animalId === e.animalId && i.status !== 'rejected' && i.id !== e.id);
  if (e.kind === 'change' && others.some(i => exitStock(i) && i.status === 'pending'))
    throw Error('Review pending animal movements before changing category.');
  if (exitStock(e) && others.some(i => i.kind === 'change' && i.status === 'pending'))
    throw Error('Review the pending category change before moving animals.');
  if (e.kind === 'change' || others.some(i => i.kind === 'change' && i.status === 'pending')) {
    if (others.some(i => i.kind === 'change' && (i.status === 'pending' || i.date >= e.date)) && e.kind === 'change')
      throw Error('Review earlier changes first. Only one category change is allowed per day.');
    if (e.kind === 'change' && others.some(i => i.date >= e.date && (i.session || exitStock(i))))
      throw Error('Choose a change date after the last production or stock movement.');
    if (others.some(i => i.kind === 'change' && i.status === 'pending' && i.date <= e.date))
      throw Error('Wait for the category change to be reviewed.');
  }
  if (!exitStock(e) && !e.session && e.kind !== 'health') return;
  const original = entries.find(i => i.id === e.animalId)?.profile;
  if (!original) throw Error('Registration missing.');
  const reserved = [e,...others].reduce((n,i) => n + (exitStock(i) ? i.quantity! : i.profile?.count || 0), 0);
  if (reserved > original.count) throw Error('Insufficient animals in this batch or ear tag already reserved.');
  if (reserved === original.count) {
    if (laterActivity([e,...others], '')) throw Error('An animal cannot have records after leaving the estate.');
  }
}
