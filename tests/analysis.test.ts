import { describe, expect, it } from "vitest";
import { generateReport } from "@/lib/analysis/generate";
import { buildAnalysisInput } from "@/lib/analysis/input";
import { ANALYSIS_SYSTEM_PROMPT, buildUserPrompt } from "@/lib/analysis/prompt";
import { AnalysisError, parseReport, type AnalysisReport } from "@/lib/analysis/report";
import { buildDashboard } from "@/lib/kpi/aggregate";
import { sale, syntheticRows } from "./helpers";

const input = buildAnalysisInput(buildDashboard(syntheticRows())!);
const report: AnalysisReport = {
  summary: "売上は¥17,000（前月比+126.7%）でした。",
  highlights: ["家具が8,000円で最大です。"],
  concerns: ["布製品は17.6%です。"],
  actions: [
    { priority: "high", action: "テスト椅子を特集する。" },
    { priority: "medium", action: "テスト皿をセットで提案する。" },
  ],
};
const parse = (value: unknown) => parseReport(JSON.stringify(value), input);

describe("Snapshot（固定データ）", () => {
  it("プロンプト", () => {
    expect(ANALYSIS_SYSTEM_PROMPT).toMatchSnapshot();
    expect(buildUserPrompt(input)).toMatchSnapshot();
  });
  it("モックの分析結果", async () => {
    expect(await generateReport(input)).toMatchSnapshot();
  });
});

describe("入力データ", () => {
  it("顧客IDを含めない", () => {
    const dashboard = buildDashboard([sale({ customer_id: "SECRET-CUSTOMER" })])!;
    expect(buildUserPrompt(buildAnalysisInput(dashboard))).not.toContain("SECRET-CUSTOMER");
  });
});

describe("増減の要因", () => {
  it("カテゴリごとの前月差を渡し、当月の売上がなくなったカテゴリも残す", () => {
    const rows = [
      sale({ category: "終了", revenue: 500 }),
      sale({ order_date: "2026-02-01", category: "継続", revenue: 300 }),
    ];
    const data = buildAnalysisInput(buildDashboard(rows)!);
    expect(data.売上.前月差).toBe("-¥200");
    expect(data.カテゴリ別売上.map((c) => [c.カテゴリ, c.売上, c.前月差])).toEqual([
      ["継続", "¥300", "+¥300"],
      ["終了", "¥0", "-¥500"],
    ]);
  });
});

describe("モック", () => {
  it.each(["2026-01", "2026-02", "2026-03"])("%s の結果が検証を通る", async (month) => {
    const data = buildAnalysisInput(buildDashboard(syntheticRows(), month)!);
    await expect(generateReport(data)).resolves.toBeDefined();
  });
  it("売上のない月や1カテゴリだけの月でも検証を通る", async () => {
    const rows = [sale(), sale({ order_date: "2026-03-01" })];
    for (const month of ["2026-01", "2026-02", "2026-03"]) {
      const data = buildAnalysisInput(buildDashboard(rows, month)!);
      await expect(generateReport(data)).resolves.toBeDefined();
    }
  });
});

describe("応答の検証", () => {
  it("正しい応答を受け入れる（前後の説明文やコードブロックも許容）", () => {
    expect(parse(report)).toEqual(report);
    const wrapped = `結果です\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\``;
    expect(parseReport(wrapped, input)).toEqual(report);
  });

  it.each(["", "申し訳ありませんが", '{"summary": "途中で'])("JSONでない応答を拒否する: %s", (raw) => {
    expect(() => parseReport(raw, input)).toThrow(AnalysisError);
  });

  it.each([
    { ...report, summary: "" },
    { ...report, summary: "長".repeat(301) },
    { ...report, highlights: undefined },
    { ...report, concerns: [] },
    { ...report, actions: [report.actions[0]] },
    { ...report, actions: [{ priority: "urgent", action: "a" }, report.actions[0]] },
  ])("項目の不足や形式違いを拒否する（%#）", (value) => {
    expect(() => parse(value)).toThrow("必要な項目");
  });

  it.each([
    "売上が30%向上します",
    "約1.7万円です",
    "¥99,999を見込む",
    "20ポイント改善",
    "2倍に増やす",
  ])("集計データにない数値を拒否する: %s", (action) => {
    const actions = [{ priority: "high" as const, action }, report.actions[0]];
    expect(() => parse({ ...report, actions })).toThrow("集計データにない数値");
  });

  it("差し替えた生成処理の応答も同じ検証を通す", async () => {
    await expect(generateReport(input, async () => "壊れた応答")).rejects.toThrow(AnalysisError);
  });
});
