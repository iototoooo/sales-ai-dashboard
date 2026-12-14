import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeMonth, uploadCsv } from "@/app/actions";
import { getConfig } from "@/lib/auth/config";
import { getSession } from "@/lib/auth/session";
import { proxy } from "@/proxy";
import { fixturePath, syntheticRows } from "./helpers";

const getUser = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: vi.fn() }));

const UPLOAD_ID = "00000000-0000-4000-8000-000000000001";
const csvText = readFileSync(fixturePath("synthetic-sales.csv"), "utf8");
const rows = syntheticRows();
const repository = {
  findUpload: vi.fn(),
  listRows: vi.fn(),
  importSales: vi.fn(),
  findReport: vi.fn(),
  claimAnalysis: vi.fn(),
  saveReport: vi.fn(),
};
function csvForm(text = csvText, name = "a.csv") {
  const form = new FormData();
  form.set("file", new File([text], name));
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getSession).mockResolvedValue({
    userId: "owner",
    label: "",
    isLocal: false,
    repository,
  });
  repository.findUpload.mockResolvedValue({ id: UPLOAD_ID, userId: "owner" });
  repository.listRows.mockResolvedValue(rows);
  repository.findReport.mockResolvedValue(null);
  repository.importSales.mockResolvedValue({ uploadId: UPLOAD_ID, created: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("動作モード", () => {
  const supabase = { SUPABASE_URL: "https://example.test", SUPABASE_PUBLISHABLE_KEY: "dummy" };
  it.each([
    [{}, "unconfigured"],
    [{ SUPABASE_URL: "https://example.test" }, "unconfigured"],
    [supabase, "supabase"],
    [{ APP_MODE: "local" }, "local"],
    [{ APP_MODE: "local", VERCEL: "1" }, "unconfigured"],
    [{ APP_MODE: "local", VERCEL: "1", ...supabase }, "supabase"],
  ])("%o → %s", (env, mode) => {
    expect(getConfig(env).mode).toBe(mode);
  });
});

describe("画面へのアクセス（proxy）", () => {
  const visit = (pathname: string) => proxy(new NextRequest(`https://app.test${pathname}`));
  beforeEach(() => {
    vi.stubEnv("APP_MODE", "");
    vi.stubEnv("SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "dummy");
  });

  it("未ログインならログイン画面へ移動し、ログイン画面自体は表示する", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await visit("/?month=2026-01");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://app.test/login");
    expect((await visit("/login")).status).toBe(200);
  });
  it("ログイン済みなら通す", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "owner" } } });
    expect((await visit("/")).status).toBe(200);
  });
  it("設定漏れのときは公開せず503にする", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    expect((await visit("/")).status).toBe(503);
  });
});

describe("取り込み（Server Action）", () => {
  it("未ログインなら保存しない", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    expect(await uploadCsv(csvForm())).toMatchObject({ status: "error" });
    expect(repository.importSales).not.toHaveBeenCalled();
  });
  it("成功件数とスキップ行を返す", async () => {
    const result = await uploadCsv(csvForm(`${csvText}2026-99-99,T1,a,b,c,1,1,1\n`));
    expect(result).toMatchObject({ status: "created", validCount: 10, skipped: [{ line: 12 }] });
    expect(repository.importSales.mock.calls[0][0]).toMatchObject({ skippedCount: 1, rows });
  });
  it("取り込み済みなら duplicate を返す", async () => {
    repository.importSales.mockResolvedValue({ uploadId: UPLOAD_ID, created: false });
    expect(await uploadCsv(csvForm())).toMatchObject({ status: "duplicate", uploadId: UPLOAD_ID });
  });
  it("全行が無効なら保存せず、理由を返す", async () => {
    const header = "order_date,customer_id,product_name,sku,quantity,revenue,cost";
    const result = await uploadCsv(csvForm(`${header}\nx,x,x,x,x,x,x\n`));
    expect(result).toMatchObject({ status: "error", skipped: [{ line: 2 }] });
    expect(repository.importSales).not.toHaveBeenCalled();
  });
  it("CSV以外と、ファイルのない送信を拒否する", async () => {
    expect(await uploadCsv(csvForm("a", "a.xlsx"))).toMatchObject({ status: "error" });
    expect(await uploadCsv(new FormData())).toMatchObject({ status: "error" });
  });
  it("内部エラーの詳細を画面に出さない", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    repository.importSales.mockRejectedValue(new Error("secret detail"));
    expect(JSON.stringify(await uploadCsv(csvForm()))).not.toContain("secret detail");
    log.mockRestore();
  });
});

describe("分析の生成（Server Action）", () => {
  it("生成して保存する", async () => {
    expect(await analyzeMonth(UPLOAD_ID, "2026-03")).toEqual({ error: null });
    expect(repository.saveReport).toHaveBeenCalledTimes(1);
  });
  it("保存済みなら再生成しない", async () => {
    repository.findReport.mockResolvedValue({});
    expect(await analyzeMonth(UPLOAD_ID, "2026-03")).toEqual({ error: null });
    expect(repository.saveReport).not.toHaveBeenCalled();
  });

  async function expectRejected(id: string, month: string) {
    expect((await analyzeMonth(id, month)).error).toBeTruthy();
    expect(repository.saveReport).not.toHaveBeenCalled();
  }
  it("未ログインなら拒否する", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    await expectRejected(UPLOAD_ID, "2026-03");
  });
  it("取り込んだ本人以外は拒否する", async () => {
    repository.findUpload.mockResolvedValue({ id: UPLOAD_ID, userId: "other" });
    await expectRejected(UPLOAD_ID, "2026-03");
  });
  it("存在しない月、全期間、不正なIDを拒否する", async () => {
    await expectRejected(UPLOAD_ID, "all");
    await expectRejected(UPLOAD_ID, "2030-01");
    await expectRejected("x", "2026-03");
  });
});
