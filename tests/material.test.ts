import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALL_PERIOD, buildDashboard } from "@/lib/kpi/aggregate";
import { fixturePath, parseOk } from "./helpers";

// 教材のCSVと正解値はGit管理外。ファイルがない環境（CIなど）ではスキップする。
// 正解値の記載がない項目（月別のリピート率、SKU順位、前月比）は independent.test.ts で検算する。
const csv = fixturePath("sample-sales.csv");
const answer = fixturePath("expected.json");

type Expected = {
  months: { month: string; revenue: number; grossProfit: number }[];
  total: Record<"revenue" | "grossProfit" | "customers" | "repeatCustomers" | "repeatRate", number>;
  categories: Record<string, number>;
};

describe.skipIf(!existsSync(csv))("教材CSV", () => {
  const load = () => parseOk(new Uint8Array(readFileSync(csv)).buffer);

  it("40件すべてを、スキップも重複もなく読み取る", () => {
    const { valid, skipped, duplicateRowCount } = load();
    expect([valid.length, skipped.length, duplicateRowCount]).toEqual([40, 0, 0]);
  });

  describe.skipIf(!existsSync(answer))("教材の正解値との完全一致", () => {
    const expected = () => JSON.parse(readFileSync(answer, "utf8")) as Expected;
    const dashboard = () => buildDashboard(load().valid, ALL_PERIOD)!;

    it("月次の売上・粗利", () => {
      const actual = dashboard().months.map(({ month, revenue, grossProfit }) => ({
        month,
        revenue,
        grossProfit,
      }));
      expect(actual).toEqual(expected().months);
    });

    it("合計の売上・粗利、総顧客数、リピーター数、リピート率", () => {
      const { revenue, grossProfit, customers, repeatCustomers, repeatRate } = dashboard().total;
      expect({ revenue, grossProfit, customers, repeatCustomers, repeatRate }).toEqual(
        expected().total,
      );
    });

    it("カテゴリ別売上", () => {
      const actual = dashboard().categories.map((item) => [item.category, item.revenue]);
      expect(Object.fromEntries(actual)).toEqual(expected().categories);
    });
  });
});
