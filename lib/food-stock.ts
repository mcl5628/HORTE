import type { EstateState, FoodItem } from './types';
import { FOOD_ITEMS, FOOD_LABELS, foodBalances } from './food';
import { calculateDailyFood } from './food-calculator';
import { addDays, todayKampala } from './format';

export type StockLevel = 'not-started' | 'unknown' | 'healthy' | 'low' | 'critical';
export interface FoodStockAlert {
  item: FoodItem;
  label: string;
  balanceKg: number;
  dailyNeedKg: number;
  reorderAtKg: number;
  daysCover: number | null;
  restockToSevenDaysKg: number;
  source: string;
  level: StockLevel;
  pendingRestockKg: number;
}

/** A three-feeding-day reorder point; one day or less is critical.
 * The baseline uses recent approved daily consumption. If there is none,
 * a completed morning-attendance calculator can supply today's demand.
 * Missing history does not invent consumption or a false low-stock threshold.
 */
export function foodStockAlerts(state: EstateState, date = todayKampala()): FoodStockAlert[] {
  const stock = foodBalances(state, date);
  const oldest = addDays(date, -20);
  const approvedUsage = (state.foodEntries || []).filter(entry => entry.kind === 'usage' && entry.status === 'approved' && entry.date >= oldest && entry.date <= date);
  const plan = calculateDailyFood(state, date);
  return FOOD_ITEMS.map(item => {
    const row = stock.find(entry => entry.item === item)!;
    const started = (state.foodEntries || []).some(entry => entry.item === item && entry.status === 'approved' && entry.date <= date);
    const byDay = new Map<string, number>();
    for (const entry of approvedUsage.filter(entry => entry.item === item)) byDay.set(entry.date, (byDay.get(entry.date) || 0) + Math.round(entry.quantityKg * 1000));
    const recentDays = [...byDay.entries()].filter(([, grams]) => grams > 0).sort(([a], [b]) => b.localeCompare(a)).slice(0, 7);
    let dailyNeedGrams = 0, source = 'Not enough approved usage history';
    if (recentDays.length) {
      dailyNeedGrams = Math.ceil(recentDays.reduce((n, [, grams]) => n + grams, 0) / recentDays.length);
      source = `Average of ${recentDays.length} recent day${recentDays.length === 1 ? '' : 's'} with approved usage`;
    } else if (plan.canPrefill && !plan.staffNotMarked && plan.quantities[item] > 0) {
      dailyNeedGrams = Math.round(plan.quantities[item] * 1000);
      source = 'Today’s completed attendance-based meal calculation';
    }
    const balanceGrams = Math.round(row.balanceKg * 1000);
    const level: StockLevel = !started ? 'not-started' : balanceGrams <= 0 ? 'critical' : !dailyNeedGrams ? 'unknown' : balanceGrams <= dailyNeedGrams ? 'critical' : balanceGrams <= dailyNeedGrams * 3 ? 'low' : 'healthy';
    return {
      item, label: FOOD_LABELS[item], balanceKg: row.balanceKg,
      dailyNeedKg: dailyNeedGrams / 1000, reorderAtKg: dailyNeedGrams * 3 / 1000,
      daysCover: dailyNeedGrams ? Math.round(balanceGrams / dailyNeedGrams * 10) / 10 : null,
      restockToSevenDaysKg: Math.max(0, Math.ceil((dailyNeedGrams * 7 - balanceGrams) / 1000 * 1000) / 1000),
      source, level, pendingRestockKg: row.pendingInKg,
    };
  });
}
