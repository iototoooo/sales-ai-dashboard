import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzeMonth } from "@/app/actions";
import { getAnalysisConfig } from "@/lib/analysis/config";
import { buildAnalysisInput } from "@/lib/analysis/input";
import { generateMockReport } from "@/lib/analysis/mock";
import { ANALYSIS_SYSTEM_PROMPT } from "@/lib/analysis/prompt";
import { getSession } from "@/lib/auth/session";
import { createLocalRepository } from "@/lib/data/local-repository";
import type { SalesRepository } from "@/lib/data/types";
import { buildDashboard } from "@/lib/kpi/aggregate";
import { sale, syntheticRows } from "./helpers";

// 通信は偽の応答に置き換える。有料APIは呼ばない。
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getSession: vi.fn() }));

const MODEL = "claude-haiku-5-5";
const MONTH = "2026-03";
const KEY = "SECRET-KEY";
const goodText = generateMockReport(buildAnalysisInput(buildDashboard(syntheticRows(), MONTH)!));

const api = vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>();
const log = vi.spyOn(console, "error");
let directory: string;
let repository: SalesRepository;
let uploadId: string;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const message = (text: string, stop_reason = "end_turn") =>
  json({
    type: "message",
    role: "assistant",
    content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }],
    stop_reason,
    usage: { input_tokens: 1, output_tokens: 1 },
  });
const login = (userId: string) =>
  vi.mocked(getSession).mockResolvedValue({ userId, label: "", isLocal: false, repository });
const importRows = async (rows = syntheticRows(), contentHash = "h") =>
  (await repository.importSales({ filename: "a.csv", contentHash, skippedCount: 0, rows })).uploadId;
const saved = () => repository.findReport({ uploadId, month: MONTH, provider: MODEL });

beforeEach(async () => {
  api.mockReset().mockImplementation(async () => message(goodText));
  log.mockReset().mockImplementation(() => {});
  vi.stubGlobal("fetch", api);
  vi.stubEnv("ANALYSIS_MODE", "claude");
  vi.stubEnv("ANTHROPIC_API_KEY", KEY);
  vi.stubEnv("ANTHROPIC_BASE_URL", "https://api.invalid");
  vi.stubEnv("APP_MODE", "");
  vi.stubEnv("SUPABASE_URL", "https://example.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "dummy");
  directory = await mkdtemp(path.join(tmpdir(), "claude-"));
  repository = createLocalRepository(directory, "owner");
  uploadId = await importRows();
  login("owner");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true });
});

describe("AI分析の設定", () => {
  const supabase = { SUPABASE_URL: "https://example.test", SUPABASE_PUBLISHABLE_KEY: "dummy" };
  const claude = { ANALYSIS_MODE: "claude", ANTHROPIC_API_KEY: "k" };
  const local = { APP_MODE: "local" };
  it.each([
    ["未設定ならモック", {}, "mock"],
    ["キーがあるだけでは有料APIを使わない", { ...supabase, ANTHROPIC_API_KEY: "k" }, "mock"],
    ["ログインあり＋明示的な指定", { ...supabase, ...claude }, MODEL],
    ["キーがない", { ...supabase, ANALYSIS_MODE: "claude" }, null],
    ["キーが空白", { ...supabase, ...claude, ANTHROPIC_API_KEY: " " }, null],
    ["指定の誤記", { ...supabase, ...claude, ANALYSIS_MODE: "cluade" }, null],
    ["ログイン未設定", claude, null],
    ["ローカルの開発サーバー", { ...claude, ...local, NODE_ENV: "development" }, MODEL],
    ["ローカルモードの本番ビルド", { ...claude, ...local, NODE_ENV: "production" }, null],
    ["Vercel上のローカルモード", { ...claude, ...local, NODE_ENV: "development", VERCEL: "1" }, null],
  ])("%s", (_, env, provider) => {
    expect(getAnalysisConfig(env).provider).toBe(provider);
  });
});

describe("Claude APIでの分析", () => {
  it("集計値だけを1回送信し、検証を通った結果を保存する", async () => {
    expect(await analyzeMonth(uploadId, MONTH)).toEqual({ error: null });
    expect(await saved()).toMatchObject({ ...JSON.parse(goodText), provider: MODEL });

    expect(api).toHaveBeenCalledTimes(1);
    const body = String(api.mock.calls[0][1]?.body);
    expect(JSON.parse(body)).toMatchObject({
      model: MODEL,
      max_tokens: 7500,
      system: ANALYSIS_SYSTEM_PROMPT,
      output_config: { format: { type: "json_schema" } },
    });
    expect(body).not.toMatch(/customer|"T\d"|T\d\b/);
    expect(body).not.toContain(KEY);
  });

  it("保存済みの結果を再利用し、もう一度送信しない", async () => {
    await analyzeMonth(uploadId, MONTH);
    expect(await analyzeMonth(uploadId, MONTH)).toEqual({ error: null });
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("同時に5回実行しても、送信は1回だけ", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => analyzeMonth(uploadId, MONTH)));
    expect(api).toHaveBeenCalledTimes(1);
    expect(results.filter((item) => item.error === null)).toHaveLength(1);
    expect(results.filter((item) => item.error?.includes("実行中"))).toHaveLength(4);
  });

  it("モックの設定では送信しない", async () => {
    vi.stubEnv("ANALYSIS_MODE", "mock");
    expect(await analyzeMonth(uploadId, MONTH)).toEqual({ error: null });
    expect(api).not.toHaveBeenCalled();
    expect(await saved()).toBeNull();
  });
});

describe("送信させない条件", () => {
  async function expectNotSent(id: string, month: string, text: string) {
    expect((await analyzeMonth(id, month)).error).toContain(text);
    expect(api).not.toHaveBeenCalled();
  }
  it("APIキーが未設定", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expectNotSent(uploadId, MONTH, "設定が完了していない");
  });
  it("未ログイン", async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    await expectNotSent(uploadId, MONTH, "ログイン");
  });
  it("他人のデータ", async () => {
    login("other");
    await expectNotSent(uploadId, MONTH, "本人のみ");
  });
  it("存在しないデータや月", async () => {
    await expectNotSent("00000000-0000-4000-8000-000000000009", MONTH, "見つかりません");
    await expectNotSent(uploadId, "2030-01", "対象月のデータがありません");
  });
  it("カテゴリが多すぎて費用の想定を超えるデータ", async () => {
    const rows = Array.from({ length: 200 }, (_, i) => sale({ category: `分類${i}` }));
    await expectNotSent(await importRows(rows, "many"), "2026-01", "多すぎる");
  });
});

describe("異常な応答", () => {
  const edited = (change: object) => JSON.stringify({ ...JSON.parse(goodText), ...change });
  const disconnected = async () => {
    throw new TypeError("fetch failed");
  };

  it.each<[string, () => Promise<Response>, string]>([
    ["JSONではない", async () => message("申し訳ありませんが"), "JSON形式ではありません"],
    ["項目の不足", async () => message(edited({ actions: [] })), "必要な項目"],
    ["集計にない数値", async () => message(edited({ summary: "売上は¥99,999です。" })), "集計データにない数値"],
    ["途中で切れた応答", async () => message(goodText, "max_tokens"), "完了できなかった"],
    ["拒否された応答", async () => message("", "refusal"), "完了できなかった"],
    ["通信の切断", disconnected, "接続できない"],
    ["認証エラー", async () => json({ error: { message: KEY } }, 401), "設定に問題"],
    ["利用上限", async () => json({ error: {} }, 429), "混み合って"],
    ["APIの障害", async () => json({ error: {} }, 529), "混み合って"],
  ])("%s: 保存も自動の再試行もせず、理由を表示する", async (_, respond, text) => {
    api.mockImplementation(respond);
    expect((await analyzeMonth(uploadId, MONTH)).error).toContain(text);
    expect(await saved()).toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain(KEY);
    // 直後に押し直しても送信しない。
    expect((await analyzeMonth(uploadId, MONTH)).error).toContain("直前に実行");
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("45秒で打ち切り、時間切れと表示する", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      api.mockImplementation(
        (_, init) =>
          new Promise((_, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError"))),
          ),
      );
      const result = analyzeMonth(uploadId, MONTH);
      await vi.waitFor(() => expect(api).toHaveBeenCalled(), { timeout: 3000 });
      await vi.advanceTimersByTimeAsync(45_000);
      expect((await result).error).toContain("時間内に返りませんでした");
      expect(api).toHaveBeenCalledTimes(1);
      expect(await saved()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
