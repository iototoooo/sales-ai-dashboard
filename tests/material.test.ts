import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildDashboard } from "@/lib/kpi/aggregate";
import { fixturePath, parseOk } from "./helpers";

// 教材のCSVと正解値はGit管理外。ファイルがない環境（CIなど）ではスキップする。
const csv = fixturePath("sample-sales.csv");
const answer = fixturePath("expected.json");

describe.skipIf(!existsSync(csv))("教材CSV", () => {
  const load = () => parseOk(new Uint8Array(readFileSync(csv)).buffer);

  it("40件すべてを、スキップも重複もなく読み取る", () => {
    const { valid, skipped, duplicateRowCount } = load();
    expect([valid.length, skipped.length, duplicateRowCount]).toEqual([40, 0, 0]);
  });

  // expected.json は教材の正解値を人が転記したもの。形式は docs/kpi-definition.md を参照。
  it.skipIf(!existsSync(answer))("教材の正解値と完全に一致する", () => {
    const { months } = JSON.parse(readFileSync(answer, "utf8")) as { months: { month: string }[] };
    expect(months.length).toBeGreaterThan(0);
    for (const expected of months) {
      const data = buildDashboard(load().valid, expected.month)!;
      const categories = Object.fromEntries(data.categories.map((c) => [c.category, c.revenue]));
      expect({ ...data.current, categories }).toMatchObject(expected);
    }
  });
});
