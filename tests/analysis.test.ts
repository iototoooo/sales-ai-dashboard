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

describe("構成比と増減の関係（計算して渡す値）", () => {
  type Amounts = Record<string, number>;
  const build = (previous: Amounts, current: Amounts) => {
    const rows = (date: string, amounts: Amounts) =>
      Object.entries(amounts).map(([category, revenue]) =>
        sale({ order_date: date, category, revenue }),
      );
    return buildAnalysisInput(
      buildDashboard([...rows("2026-01-01", previous), ...rows("2026-02-01", current)], "2026-02")!,
    );
  };
  const amount = (value: string) => Number(value.replace(/[^\d-]/g, ""));

  it("構成比が最大のカテゴリを渡し、同額なら両方を渡す", () => {
    expect(build({ 甲: 900, 乙: 100 }, { 甲: 200, 乙: 600 }).売上構成比が最大のカテゴリ).toEqual({
      カテゴリ: ["乙"],
      構成比: "75.0%",
      前月に最大だったカテゴリ: ["甲"],
    });
    expect(build({ 甲: 1 }, { 甲: 300, 乙: 300 }).売上構成比が最大のカテゴリ.カテゴリ).toHaveLength(2);
  });

  it.each([
    ["増加が減少を上回る", { 甲: 100, 乙: 400 }, { 甲: 900, 乙: 100 }, "増加額の合計は全体の増加額を上回る"],
    ["減少が増加を上回る", { 甲: 900, 乙: 100 }, { 甲: 100, 乙: 400 }, "減少額の合計は全体の減少額を上回る"],
    ["同額で相殺", { 甲: 100, 乙: 400 }, { 甲: 400, 乙: 100 }, "同額で相殺"],
    ["増加のみ", { 甲: 100 }, { 甲: 200, 乙: 50 }, "減少したカテゴリはなく"],
    ["減少のみ（売上がなくなったカテゴリ）", { 甲: 100, 乙: 50 }, { 甲: 80 }, "増加したカテゴリはなく"],
    ["変化なし", { 甲: 100 }, { 甲: 100 }, "前月と同額"],
  ])("カテゴリ別増減の合計が全体と一致し、関係を正しく表す: %s", (_, previous, current, relation) => {
    const data = build(previous as Amounts, current as Amounts);
    const change = data.売上増減の内訳;
    if (typeof change === "string") throw new Error(change);
    const total = data.カテゴリ別売上.reduce((sum, row) => sum + amount(row.前月差), 0);
    expect(total).toBe(amount(data.売上.前月差));
    expect(amount(change.増加額の合計) + amount(change.減少額の合計)).toBe(total);
    expect(change.全体の前月差).toBe(data.売上.前月差);
    expect(change.関係).toContain(relation);
  });

  it("前月がなければ、増減の関係を作らない", () => {
    const data = buildAnalysisInput(buildDashboard([sale()])!);
    expect(data.売上増減の内訳).toContain("比較できない");
    expect(data.売上構成比が最大のカテゴリ.前月に最大だったカテゴリ).toBe("確認できない");
  });

  it("施策を行う翌月を渡す（年をまたぐ場合も含む）", () => {
    const next = (date: string) =>
      buildAnalysisInput(buildDashboard([sale({ order_date: date })])!).施策を行う翌月;
    expect(next("2026-11-30")).toBe("2026年12月");
    expect(next("2026-12-01")).toBe("2027年1月");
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
