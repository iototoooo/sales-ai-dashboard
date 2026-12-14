import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("有料分析の実行権（ローカル）", () => {
  const key = { uploadId: "u", month: "2026-01", provider: "claude-haiku-5-5" };
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "sales-"));
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T00:00:00Z") });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(directory, { recursive: true });
  });
  const wait = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

  it("同時に呼ばれても1つだけが取れる", async () => {
    // リポジトリは画面の操作ごとに作り直されるため、別々に作って試す。
    const results = await Promise.all(
      Array.from({ length: 5 }, () => createLocalRepository(directory, "u1").claimAnalysis(key)),
    );
    expect(results.sort()).toEqual(["busy", "busy", "busy", "busy", "claimed"]);
  });

  it("2分後に再実行でき、同じ月は3回まで", async () => {
    const repository = createLocalRepository(directory, "u1");
    for (let i = 0; i < 3; i++) {
      expect(await repository.claimAnalysis(key)).toBe("claimed");
      wait(1);
      expect(await repository.claimAnalysis(key)).toBe("busy");
      wait(2);
    }
    expect(await repository.claimAnalysis(key)).toBe("limit");
  });

  it("全体で24時間に20回まで", async () => {
    const repository = createLocalRepository(directory, "u1");
    for (let i = 0; i < 20; i++) {
      expect(await repository.claimAnalysis({ ...key, uploadId: `u${i}` })).toBe("claimed");
    }
    expect(await repository.claimAnalysis(key)).toBe("limit");
    wait(24 * 60 + 1);
    expect(await repository.claimAnalysis(key)).toBe("claimed");
  });
});

describe("Supabaseの実行権", () => {
  const key = { uploadId: "u", month: "2026-01", provider: "claude-haiku-5-5" };
  const claim = (response: object) =>
    createSupabaseRepository({ rpc: async () => response } as unknown as SupabaseClient).claimAnalysis(key);

  it("結果を返し、記録できなければ送信させない", async () => {
    expect(await claim({ data: "busy", error: null })).toBe("busy");
    await expect(claim({ data: null, error: { message: "x" } })).rejects.toThrow("記録できません");
    await expect(claim({ data: "unknown", error: null })).rejects.toThrow();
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
