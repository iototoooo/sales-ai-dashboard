import type { SaleRow } from "@/lib/csv/types";

/*
 * KPIの定義（docs/kpi-definition.md と対応）
 * - 売上: revenue の合計。revenue は行の合計額なので quantity を掛けない。
 * - 粗利: revenue の合計 − cost の合計。cost も行の合計額。
 * - リピーター: 2ヶ月以上で購入した顧客（教材の定義）。
 * - 全期間のリピート率: 全購入者のうちリピーターの割合（教材の計算式）。
 * - 月のリピート率: 当月の購入者のうち、当月末までのデータでリピーターに当たる人の割合。
 *   つまり「過去の月にも購入した人」の割合。教材に月別の式はなく、上の定義を月に当てはめた。
 * 金額はすべて円の整数で計算し、割合だけを最後に1回丸める。
 */

/** 表示期間に月ではなく全期間を指定するときの値 */
export const ALL_PERIOD = "all";

export type PeriodKpi = {
  /** YYYY-MM、または ALL_PERIOD */
  month: string;
  revenue: number;
  grossProfit: number;
  quantity: number;
  customers: number;
  repeatCustomers: number;
  /** %（小数1桁）。購入者がいない月は null。 */
  repeatRate: number | null;
};

export type CategorySales = { category: string; revenue: number; share: number | null };
export type SkuSales = { sku: string; productName: string; quantity: number; revenue: number };

/** 整数同士の比率を%の小数1桁で返す。Excel の ROUND と同じ四捨五入。分母0は null。 */
export function percent(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  const negative = numerator < 0 !== denominator < 0;
  const n = BigInt(Math.abs(numerator));
  const d = BigInt(Math.abs(denominator));
  const tenths = Number((n * BigInt(2000) + d) / (d * BigInt(2)));
  return negative && tenths !== 0 ? -tenths / 10 : tenths / 10;
}

export function changeRate(current: number, previous: number | undefined): number | null {
  // 前月が0以下だと増減率に意味がないため算出しない。
  if (previous === undefined || previous <= 0) return null;
  return percent(current - previous, previous);
}

/** %どうしの差（ポイント）。小数1桁どうしなので整数に直して引く。 */
export function pointChange(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  return (Math.round(current * 10) - Math.round(previous * 10)) / 10;
}

const monthOf = (row: SaleRow) => row.order_date.slice(0, 7);

const rowsIn = (rows: SaleRow[], period: string) =>
  period === ALL_PERIOD ? rows : rows.filter((row) => monthOf(row) === period);

const sum = (rows: SaleRow[], key: "revenue" | "cost" | "quantity") =>
  rows.reduce((total, row) => total + row[key], 0);

export function previousMonth(month: string): string {
  const [year, value] = month.split("-").map(Number);
  return value === 1 ? `${year - 1}-12` : `${year}-${String(value - 1).padStart(2, "0")}`;
}

/** 最初の月から最後の月まで、売上のない月も含めて返す。 */
export function listMonths(rows: SaleRow[]): string[] {
  const present = [...new Set(rows.map(monthOf))].sort();
  if (present.length === 0) return [];
  const months = [present[present.length - 1]];
  while (months[0] > present[0]) months.unshift(previousMonth(months[0]));
  return months;
}

/** 2ヶ月以上で購入した顧客を返す。同じ月に何度購入しても1ヶ月と数える。 */
function findRepeaters(rows: SaleRow[]): Set<string> {
  const months = new Map<string, Set<string>>();
  for (const row of rows) {
    const seen = months.get(row.customer_id) ?? new Set<string>();
    months.set(row.customer_id, seen.add(monthOf(row)));
  }
  return new Set([...months].filter(([, seen]) => seen.size >= 2).map(([id]) => id));
}

export function aggregatePeriod(rows: SaleRow[], period: string): PeriodKpi {
  const current = rowsIn(rows, period);
  const history = period === ALL_PERIOD ? rows : rows.filter((row) => monthOf(row) <= period);
  const repeaters = findRepeaters(history);
  const customers = new Set(current.map((row) => row.customer_id));
  const repeatCustomers = [...customers].filter((id) => repeaters.has(id)).length;
  const revenue = sum(current, "revenue");
  return {
    month: period,
    revenue,
    grossProfit: revenue - sum(current, "cost"),
    quantity: sum(current, "quantity"),
    customers: customers.size,
    repeatCustomers,
    repeatRate: percent(repeatCustomers, customers.size),
  };
}

export const aggregateMonths = (rows: SaleRow[]): PeriodKpi[] =>
  listMonths(rows).map((month) => aggregatePeriod(rows, month));

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function aggregateCategories(rows: SaleRow[], period: string): CategorySales[] {
  const current = rowsIn(rows, period);
  const total = sum(current, "revenue");
  const totals = new Map<string, number>();
  for (const row of current) {
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.revenue);
  }
  return [...totals]
    .map(([category, revenue]) => ({ category, revenue, share: percent(revenue, total) }))
    .sort((a, b) => b.revenue - a.revenue || compareText(a.category, b.category));
}

/** 数量の多い順に上位を返す。同数なら売上、次にSKUの順。商品名は最新の表記を使う。 */
export function topSkus(rows: SaleRow[], period: string, limit = 10): SkuSales[] {
  const totals = new Map<string, SkuSales & { latest: string }>();
  for (const row of rowsIn(rows, period)) {
    const item = totals.get(row.sku) ?? {
      sku: row.sku,
      productName: row.product_name,
      quantity: 0,
      revenue: 0,
      latest: row.order_date,
    };
    item.quantity += row.quantity;
    item.revenue += row.revenue;
    if (row.order_date > item.latest) {
      item.latest = row.order_date;
      item.productName = row.product_name;
    }
    totals.set(row.sku, item);
  }
  return [...totals.values()]
    .sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue || compareText(a.sku, b.sku))
    .slice(0, limit)
    .map(({ sku, productName, quantity, revenue }) => ({ sku, productName, quantity, revenue }));
}

export type Dashboard = {
  /** YYYY-MM、または ALL_PERIOD */
  month: string;
  months: PeriodKpi[];
  current: PeriodKpi;
  previous: PeriodKpi | null;
  change: {
    revenue: number | null;
    grossProfit: number | null;
    /** ポイント差 */
    repeatRate: number | null;
  };
  /** 全期間の合計 */
  total: PeriodKpi;
  categories: CategorySales[];
  previousCategories: CategorySales[];
  skus: SkuSales[];
};

/** 指定期間（未指定・範囲外なら最新月）のダッシュボード用データをまとめる。 */
export function buildDashboard(rows: SaleRow[], requested?: string): Dashboard | null {
  const months = aggregateMonths(rows);
  if (months.length === 0) return null;
  const total = aggregatePeriod(rows, ALL_PERIOD);
  const found = months.findIndex((item) => item.month === requested);
  const index = found === -1 ? months.length - 1 : found;
  const isAll = requested === ALL_PERIOD;
  const current = isAll ? total : months[index];
  const previous = isAll ? null : (months[index - 1] ?? null);
  return {
    month: current.month,
    months,
    current,
    previous,
    change: {
      revenue: changeRate(current.revenue, previous?.revenue),
      grossProfit: changeRate(current.grossProfit, previous?.grossProfit),
      repeatRate: pointChange(current.repeatRate, previous?.repeatRate ?? null),
    },
    total,
    categories: aggregateCategories(rows, current.month),
    previousCategories: previous ? aggregateCategories(rows, previous.month) : [],
    skus: topSkus(rows, current.month),
  };
}
