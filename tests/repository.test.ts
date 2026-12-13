import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalRepository } from "@/lib/data/local-repository";
import { createSupabaseRepository } from "@/lib/data/supabase-repository";
import { sale } from "./helpers";

describe("ローカル保存", () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "sales-"));
  });
  afterEach(() => rm(directory, { recursive: true }));

  it("保存・重複検出・最新の取得・分析の再利用", async () => {
    const repository = createLocalRepository(directory, "u1");
    expect(await repository.findUpload()).toBeNull();
    const input = { filename: "a.csv", contentHash: "h1", skippedCount: 2, rows: [sale()] };
    const { uploadId, created } = await repository.importSales(input);
    expect(created).toBe(true);
    expect(await repository.importSales(input)).toEqual({ uploadId, created: false });
    const second = await repository.importSales({ ...input, contentHash: "h2" });

    const latest = await repository.findUpload();
    expect(latest).toMatchObject({ id: second.uploadId, userId: "u1", skippedCount: 2 });
    expect(await repository.listRows(latest!)).toEqual([sale()]);

    const key = { uploadId: second.uploadId, month: "2026-01", provider: "mock" };
    const report = { summary: "1回目", highlights: ["a"], concerns: ["b"], actions: [] };
    await repository.saveReport(key, report);
    await repository.saveReport(key, { ...report, summary: "2回目" });
    expect((await repository.findReport(key))?.summary).toBe("1回目");
    expect(await repository.findReport({ ...key, month: "2026-02" })).toBeNull();
  });
});

describe("Supabaseからの明細取得", () => {
  /** 1回の応答を maxRows 件で打ち切る、実際のAPIと同じ挙動の代用品。 */
  function fakeClient(stored: object[], maxRows: number) {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      range: async (from: number, to: number) => ({
        data: stored.slice(from, Math.min(to + 1, from + maxRows)),
        error: null,
      }),
    };
    return { from: () => query } as unknown as SupabaseClient;
  }
  const upload = (rowCount: number) => ({
    id: "x",
    userId: "u",
    filename: "a.csv",
    rowCount,
    skippedCount: 0,
    uploadedAt: "",
  });
  const stored = Array.from({ length: 2500 }, (_, i) => sale({ revenue: i }));

  it.each([1000, 300])("1回%d件の上限があっても全件を取得する", async (maxRows) => {
    const rows = await createSupabaseRepository(fakeClient(stored, maxRows)).listRows(upload(2500));
    expect(rows).toEqual(stored);
  });

  it("件数が合わなければ集計せずエラーにする", async () => {
    const repository = createSupabaseRepository(fakeClient(stored, 1000));
    await expect(repository.listRows(upload(2501))).rejects.toThrow("件数が一致しません");
  });
});
