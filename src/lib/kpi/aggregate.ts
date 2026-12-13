import type { SaleRow } from "@/lib/csv/types";

/*
 * KPIの定義（docs/kpi-definition.md と対応）
 * - 売上: revenue の合計。revenue は行の合計額なので quantity を掛けない。
 * - 粗利: revenue の合計 − cost の合計。cost も行の合計額。
 * - リピート率: その月の購入者のうち、データ内でその月末までに
 *   「異なる日」に2回以上購入した人の割合。
 * 金額はすべて円の整数で計算し、割合だけを最後に1回丸める。
 */

export type MonthlyKpi = {
  /** YYYY-MM */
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

/** 指定日までのデータで、異なる日に2回以上購入した顧客を返す。 */
function repeatersIn(rows: SaleRow[]): Set<string> {
  const dates = new Map<string, Set<string>>();
  for (const row of rows) {
    const seen = dates.get(row.customer_id) ?? new Set<string>();
    dates.set(row.customer_id, seen.add(row.order_date));
  }
  return new Set([...dates].filter(([, days]) => days.size >= 2).map(([id]) => id));
}

export function aggregateMonths(rows: SaleRow[]): MonthlyKpi[] {
  return listMonths(rows).map((month) => {
    const current = rows.filter((row) => monthOf(row) === month);
    const repeaters = repeatersIn(rows.filter((row) => monthOf(row) <= month));
    const customers = new Set(current.map((row) => row.customer_id));
    const repeatCustomers = [...customers].filter((id) => repeaters.has(id)).length;
    const revenue = sum(current, "revenue");
    return {
      month,
      revenue,
      grossProfit: revenue - sum(current, "cost"),
      quantity: sum(current, "quantity"),
      customers: customers.size,
      repeatCustomers,
      repeatRate: percent(repeatCustomers, customers.size),
    };
  });
}

/** データ全期間のリピート率（2回以上購入した人 ÷ 全購入者）。 */
export function overallRepeat(rows: SaleRow[]) {
  const customers = new Set(rows.map((row) => row.customer_id)).size;
  const repeatCustomers = repeatersIn(rows).size;
  return { customers, repeatCustomers, repeatRate: percent(repeatCustomers, customers) };
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function aggregateCategories(rows: SaleRow[], month: string): CategorySales[] {
  const current = rows.filter((row) => monthOf(row) === month);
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
export function topSkus(rows: SaleRow[], month: string, limit = 10): SkuSales[] {
  const totals = new Map<string, SkuSales & { latest: string }>();
  for (const row of rows) {
    if (monthOf(row) !== month) continue;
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
  month: string;
  months: MonthlyKpi[];
  current: MonthlyKpi;
  previous: MonthlyKpi | null;
  change: {
    revenue: number | null;
    grossProfit: number | null;
    /** ポイント差 */
    repeatRate: number | null;
  };
  overall: ReturnType<typeof overallRepeat>;
  categories: CategorySales[];
  previousCategories: CategorySales[];
  skus: SkuSales[];
};

/** 指定月（未指定・範囲外なら最新月）のダッシュボード用データをまとめる。 */
export function buildDashboard(rows: SaleRow[], requestedMonth?: string): Dashboard | null {
  const months = aggregateMonths(rows);
  if (months.length === 0) return null;
  const requested = months.findIndex((item) => item.month === requestedMonth);
  const index = requested === -1 ? months.length - 1 : requested;
  const current = months[index];
  const previous = months[index - 1] ?? null;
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
    overall: overallRepeat(rows),
    categories: aggregateCategories(rows, current.month),
    previousCategories: previous ? aggregateCategories(rows, previous.month) : [],
    skus: topSkus(rows, current.month),
  };
}
