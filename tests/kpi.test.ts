import { describe, expect, it } from "vitest";
import {
  ALL_PERIOD,
  aggregateMonths,
  buildDashboard,
  changeRate,
  listMonths,
  percent,
  pointChange,
  topSkus,
} from "@/lib/kpi/aggregate";
import { sale, syntheticRows } from "./helpers";

// 期待値は synthetic-sales.csv から手計算した値。
describe("自作データの集計", () => {
  const dashboard = buildDashboard(syntheticRows())!;

  it("月次の売上・粗利・数量・リピート率", () => {
    const actual = dashboard.months.map((m) => [
      m.month,
      m.revenue,
      m.grossProfit,
      m.quantity,
      `${m.repeatCustomers}/${m.customers}`,
      m.repeatRate,
    ]);
    expect(actual).toEqual([
      ["2026-01", 10000, 5000, 5, "0/3", 0],
      ["2026-02", 7500, 3600, 4, "1/2", 50],
      ["2026-03", 17000, 8100, 8, "2/3", 66.7],
    ]);
  });

  it("前月比", () => {
    expect(dashboard.change).toEqual({ revenue: 126.7, grossProfit: 125, repeatRate: 16.7 });
    expect(buildDashboard(syntheticRows(), "2026-02")!.change).toEqual({
      revenue: -25,
      grossProfit: -28,
      repeatRate: 50,
    });
  });

  it("最初の月は前月比を出さない", () => {
    const first = buildDashboard(syntheticRows(), "2026-01")!;
    expect(first.previous).toBeNull();
    expect(first.change).toEqual({ revenue: null, grossProfit: null, repeatRate: null });
  });

  it("全期間を選ぶと、合計・カテゴリ別・SKUを通算し、前月比は出さない", () => {
    const all = buildDashboard(syntheticRows(), ALL_PERIOD)!;
    expect(all.current).toEqual({
      month: ALL_PERIOD,
      revenue: 34500,
      grossProfit: 16700,
      quantity: 17,
      customers: 5,
      repeatCustomers: 3,
      repeatRate: 60,
    });
    expect(all.current).toEqual(dashboard.total);
    expect(all.change).toEqual({ revenue: null, grossProfit: null, repeatRate: null });
    expect(all.categories.map((item) => [item.category, item.revenue])).toEqual([
      ["家具", 16000],
      ["食器", 12500],
      ["布製品", 6000],
    ]);
    expect(all.skus[0]).toMatchObject({ sku: "S-TOWEL", quantity: 6 });
  });

  it("カテゴリ別は選択月だけを集計し、合計が月の売上と一致する", () => {
    expect(dashboard.categories).toEqual([
      { category: "家具", revenue: 8000, share: 47.1 },
      { category: "食器", revenue: 6000, share: 35.3 },
      { category: "布製品", revenue: 3000, share: 17.6 },
    ]);
    expect(dashboard.categories.reduce((total, item) => total + item.revenue, 0)).toBe(17000);
  });

  it("SKUは数量順、同数なら売上順", () => {
    expect(dashboard.skus.map((item) => [item.sku, item.quantity, item.revenue])).toEqual([
      ["S-DISH", 3, 6000],
      ["S-TOWEL", 3, 3000],
      ["S-CHAIR", 2, 8000],
    ]);
  });

  it("範囲外の月を指定されたら最新月を表示する", () => {
    expect(buildDashboard(syntheticRows(), "2030-01")!.month).toBe("2026-03");
    expect(buildDashboard([])).toBeNull();
  });
});

describe("境界値", () => {
  it("同じ月に何度購入しても、2ヶ月以上の購入がなければリピーターにしない", () => {
    const rows = [sale(), sale({ order_date: "2026-01-20" })];
    expect(aggregateMonths(rows)[0].repeatRate).toBe(0);
    expect(buildDashboard(rows)!.total.repeatRate).toBe(0);
  });

  it("翌月以降の購入は、その月のリピート率に影響しない", () => {
    const rows = [sale(), sale({ order_date: "2026-02-01" })];
    expect(aggregateMonths(rows).map((m) => m.repeatRate)).toEqual([0, 100]);
  });

  it("売上のない月も推移に含め、その翌月の前月比は出さない", () => {
    const rows = [sale({ order_date: "2025-12-31" }), sale({ order_date: "2026-02-01" })];
    expect(listMonths(rows)).toEqual(["2025-12", "2026-01", "2026-02"]);
    expect(aggregateMonths(rows)[1]).toMatchObject({ revenue: 0, repeatRate: null });
    expect(buildDashboard(rows)!.change.revenue).toBeNull();
    expect(buildDashboard(rows, "2026-01")!.change.revenue).toBe(-100);
  });

  it("粗利が赤字でも符号を保つ", () => {
    expect(aggregateMonths([sale({ revenue: 100, cost: 130 })])[0].grossProfit).toBe(-30);
  });

  it("SKUは上位10件まで。表記揺れは同じSKUにまとめる", () => {
    const many = Array.from({ length: 12 }, (_, i) => sale({ sku: `S-${i}`, quantity: i + 1 }));
    const quantities = topSkus(many, "2026-01").map((item) => item.quantity);
    expect(quantities).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    const renamed = [sale({ order_date: "2026-01-09", product_name: "新名称" }), sale()];
    expect(topSkus(renamed, "2026-01")).toEqual([
      { sku: "S-1", productName: "新名称", quantity: 2, revenue: 200 },
    ]);
  });

  it("四捨五入とゼロ除算", () => {
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(5, 10000)).toBe(0.1); // 0.05% → 0.1
    expect(percent(-5, 10000)).toBe(-0.1);
    expect(percent(1, 0)).toBeNull();
    expect(changeRate(100, 100)).toBe(0);
    expect(changeRate(100, 0)).toBeNull();
    expect(changeRate(100, -50)).toBeNull();
    expect(changeRate(100, undefined)).toBeNull();
    expect(pointChange(38.5, 46.7)).toBe(-8.2);
  });

  it("大きな金額でも誤差が出ない", () => {
    const rows = Array.from({ length: 30000 }, () => sale({ revenue: 9_999_999_999, cost: 1 }));
    const [month] = aggregateMonths(rows);
    expect(month.revenue).toBe(299_999_999_970_000);
    expect(month.grossProfit).toBe(299_999_999_940_000);
  });
});
