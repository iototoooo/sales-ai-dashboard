import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERIOD, buildDashboard } from "@/lib/kpi/aggregate";
import { fixturePath, parseOk } from "./helpers";

// アプリの集計を、別の実装（SQL）の結果と突き合わせる。
// 教材の正解値に記載がない、月別のリピート率・SKU順位・前月比もここで検算する。
let db: PGlite;
beforeAll(async () => {
  db = await PGlite.create();
}, 60_000);
afterAll(() => db.close());

const KPI = `
  with p(period) as (select distinct to_char(d, 'YYYY-MM') from s union all select 'all')
  select period,
    sum(revenue)::int as revenue,
    sum(revenue - cost)::int as profit,
    sum(quantity)::int as quantity,
    count(distinct customer)::int as customers,
    count(distinct customer) filter (where (
      select count(distinct date_trunc('month', h.d)) from s h
      where h.customer = s.customer and (period = 'all' or to_char(h.d, 'YYYY-MM') <= period)
    ) >= 2)::int as repeaters
  from p join s on period = 'all' or to_char(s.d, 'YYYY-MM') = period
  group by period order by period`;
const CHANGE = `
  with m as (select date_trunc('month', d) as m, sum(revenue) as r, sum(revenue - cost) as g from s group by 1)
  select to_char(a.m, 'YYYY-MM') as month, round((a.r - b.r) * 100 / b.r, 1)::float as revenue,
    round((a.g - b.g) * 100 / b.g, 1)::float as profit
  from m a left join m b on b.m = a.m - interval '1 month' order by 1`;
const CATEGORY = `
  select category, sum(revenue)::int as revenue,
    round(sum(revenue) * 100.0 / sum(sum(revenue)) over (), 1)::float as share
  from s where $1 in ('all', to_char(d, 'YYYY-MM'))
  group by category order by sum(revenue) desc, category collate "C"`;
const SKU = `
  select sku, sum(quantity)::int as quantity, sum(revenue)::int as revenue
  from s where $1 in ('all', to_char(d, 'YYYY-MM'))
  group by sku order by sum(quantity) desc, sum(revenue) desc, sku collate "C" limit 10`;

describe.each(["synthetic-sales.csv", "sample-sales.csv"])("SQLによる検算: %s", (name) => {
  const file = fixturePath(name);
  it.skipIf(!existsSync(file))("KPI・前月比・カテゴリ別・SKU順位が一致する", async () => {
    const text = readFileSync(file, "utf8");
    await db.exec(`drop table if exists s; create table s (d date, customer text, product text,
      category text, sku text, quantity int, revenue numeric, cost numeric)`);
    // アプリのCSV処理も経由せず、PostgreSQL自身に読み込ませる。
    await db.query("copy s from '/dev/blob' with (format csv, header true)", [], {
      blob: new Blob([text]),
    });
    const rows = parseOk(text).valid;
    const all = buildDashboard(rows, ALL_PERIOD)!;

    const kpi = [...all.months, all.total].map((item) => ({
      period: item.month,
      revenue: item.revenue,
      profit: item.grossProfit,
      quantity: item.quantity,
      customers: item.customers,
      repeaters: item.repeatCustomers,
    }));
    expect(kpi).toEqual((await db.query(KPI)).rows);

    const change = all.months.map(({ month }) => {
      const { revenue, grossProfit } = buildDashboard(rows, month)!.change;
      return { month, revenue, profit: grossProfit };
    });
    expect(change).toEqual((await db.query(CHANGE)).rows);

    for (const { period } of kpi) {
      const { categories, skus } = buildDashboard(rows, period)!;
      expect(categories).toEqual((await db.query(CATEGORY, [period])).rows);
      const ranking = skus.map(({ sku, quantity, revenue }) => ({ sku, quantity, revenue }));
      expect(ranking).toEqual((await db.query(SKU, [period])).rows);
    }
  });
});
