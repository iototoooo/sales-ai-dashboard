import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashSales } from "@/lib/data/hash";
import { sale, syntheticRows } from "./helpers";

// 実際のマイグレーションを、組み込みのPostgreSQL上で実行して検証する。
// Supabaseが用意する auth スキーマとロールだけを最小限で再現している。
const ALICE = "00000000-0000-4000-8000-000000000001";
const BOB = "00000000-0000-4000-8000-000000000002";
const migrations = ["0001_init.sql", "0002_analysis_runs.sql"].map(
  (name) => new URL(`../supabase/migrations/${name}`, import.meta.url),
);
let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    insert into auth.users values ('${ALICE}'), ('${BOB}');
  `);
  for (const file of migrations) await db.exec(readFileSync(file, "utf8"));
}, 60_000);
afterAll(() => db.close());
beforeEach(() => db.exec("reset role; truncate public.uploads cascade;"));

async function actAs(role: "anon" | "authenticated", user = "") {
  await db.exec(
    `reset role; select set_config('request.jwt.claim.sub', '${user}', false); set role ${role};`,
  );
}
const rows = syntheticRows();
async function importSales(data: unknown[] = rows, hash = hashSales(rows, 0)) {
  const result = await db.query<{ result_id: string; created: boolean }>(
    "select * from public.import_sales($1, $2, $3, $4::jsonb)",
    ["test.csv", hash, 0, JSON.stringify(data)],
  );
  return result.rows[0];
}
const count = async (table: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`)).rows[0].n;
const insertReport = (uploadId: string) =>
  db.query(
    `insert into public.reports
       (upload_id, month, provider, summary, highlights, concerns, action_items)
     values ($1, '2026-03', 'mock', 's', '[]', '[]', '[]')`,
    [uploadId],
  );

describe("取り込み", () => {
  it("全行を元の順序と値のまま保存する", async () => {
    await actAs("authenticated", ALICE);
    expect((await importSales()).created).toBe(true);
    const saved = await db.query(
      `select order_date::text, customer_id, product_name, category, sku,
        quantity::int, revenue::int, cost::int from public.sales_data order by row_no`,
    );
    expect(saved.rows).toEqual(rows);
    expect((await db.query("select user_id, row_count from public.uploads")).rows).toEqual([
      { user_id: ALICE, row_count: rows.length },
    ]);
  });

  it("同じ内容は別のユーザーでも二重に保存しない", async () => {
    await actAs("authenticated", ALICE);
    const first = await importSales();
    await actAs("authenticated", BOB);
    expect(await importSales()).toEqual({ result_id: first.result_id, created: false });
    expect(await count("sales_data")).toBe(rows.length);
  });

  it.each([{ revenue: 10.5 }, { cost: -1 }, { quantity: 0 }, { order_date: "2026-02-30" }])(
    "不正な行があれば全体を取り消す: %o",
    async (invalid) => {
      await actAs("authenticated", ALICE);
      await expect(importSales([sale(), { ...sale(), ...invalid }])).rejects.toThrow();
      expect(await count("uploads")).toBe(0);
      expect(await count("sales_data")).toBe(0);
    },
  );
});

describe("アクセス制御（RLS）", () => {
  it("未ログインでは閲覧も取り込みもできない", async () => {
    await actAs("authenticated", ALICE);
    await importSales();
    await actAs("anon");
    for (const table of ["uploads", "sales_data", "reports"]) {
      await expect(count(table)).rejects.toThrow(/permission denied/);
    }
    await expect(importSales()).rejects.toThrow(/permission denied/);
  });

  it("ログイン済みなら他の人の取り込みも閲覧できる", async () => {
    await actAs("authenticated", ALICE);
    await importSales();
    await actAs("authenticated", BOB);
    expect(await count("sales_data")).toBe(rows.length);
  });

  it("他の人の名義での取り込みや、他の人のデータへの追加はできない", async () => {
    await actAs("authenticated", ALICE);
    const { result_id } = await importSales();
    await actAs("authenticated", BOB);
    const asAlice = db.query(
      `insert into public.uploads (user_id, filename, row_count, content_hash)
       values ($1, 'x', 1, $2)`,
      [ALICE, "a".repeat(64)],
    );
    await expect(asAlice).rejects.toThrow(/row-level security/);
    const extraRow = db.query(
      `insert into public.sales_data
         (upload_id, row_no, order_date, customer_id, product_name, category, sku, quantity, revenue, cost)
       values ($1, 99, '2026-01-01', 'x', 'x', 'x', 'x', 1, 1, 1)`,
      [result_id],
    );
    await expect(extraRow).rejects.toThrow(/row-level security/);
    await expect(insertReport(result_id)).rejects.toThrow(/row-level security/);
  });

  it("取り込んだ本人でも更新・削除はできない", async () => {
    await actAs("authenticated", ALICE);
    await importSales();
    await expect(db.exec("update public.sales_data set revenue = 0")).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.exec("delete from public.uploads")).rejects.toThrow(/permission denied/);
  });

  it("分析は本人だけが、同じ月に1回だけ保存できる", async () => {
    await actAs("authenticated", ALICE);
    const { result_id } = await importSales();
    await insertReport(result_id);
    await expect(insertReport(result_id)).rejects.toThrow(/duplicate key/);
  });
});

describe("有料分析の実行権", () => {
  const claim = async (uploadId: string, month = "2026-03") =>
    (
      await db.query<{ result: string }>("select public.claim_analysis($1, $2, $3) as result", [
        uploadId,
        month,
        "claude-haiku-5-5",
      ])
    ).rows[0].result;
  /** 実行済みの記録を過去にずらす（管理者として操作）。 */
  async function moveBack(interval: string) {
    await db.exec(`reset role; update public.analysis_runs set started_at = started_at - interval '${interval}'`);
    await actAs("authenticated", ALICE);
  }

  it("続けて実行できず、2分後に再実行でき、同じ月は3回まで", async () => {
    await actAs("authenticated", ALICE);
    const { result_id } = await importSales();
    for (let i = 0; i < 3; i++) {
      expect(await claim(result_id)).toBe("claimed");
      expect(await claim(result_id)).toBe("busy");
      await moveBack("3 minutes");
    }
    expect(await claim(result_id)).toBe("limit");
    expect(await claim(result_id, "2026-02")).toBe("claimed");
  });

  it("全体で24時間に20回まで", async () => {
    await actAs("authenticated", ALICE);
    const { result_id } = await importSales();
    const month = (i: number) => `${2000 + i}-01`;
    for (let i = 0; i < 20; i++) expect(await claim(result_id, month(i))).toBe("claimed");
    expect(await claim(result_id, month(20))).toBe("limit");
    await moveBack("25 hours");
    expect(await claim(result_id, month(20))).toBe("claimed");
  });

  it("未ログインと、取り込んだ本人以外は実行権を取れない", async () => {
    await actAs("authenticated", ALICE);
    const { result_id } = await importSales();
    await actAs("authenticated", BOB);
    await expect(claim(result_id)).rejects.toThrow(/not allowed/);
    await actAs("authenticated");
    await expect(claim(result_id)).rejects.toThrow(/not allowed/);
    await actAs("anon");
    await expect(claim(result_id)).rejects.toThrow(/permission denied/);
  });

  it("記録を直接読み書きして制限を外すことはできない", async () => {
    await actAs("authenticated", ALICE);
    await claim((await importSales()).result_id);
    await expect(count("analysis_runs")).rejects.toThrow(/permission denied/);
    await expect(db.exec("delete from public.analysis_runs")).rejects.toThrow(/permission denied/);
  });
});
