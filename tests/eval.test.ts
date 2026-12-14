import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkActions, checkConsistency } from "@/lib/analysis/checks";
import { buildAnalysisInput } from "@/lib/analysis/input";
import { generateMockReport } from "@/lib/analysis/mock";
import { buildDashboard } from "@/lib/kpi/aggregate";
import {
  buildRequest,
  checkReport,
  decide,
  maxCost,
  type EvalRecord,
} from "../scripts/eval/plan";
import { execute, loadRecords } from "../scripts/eval/run";
import { sale, syntheticRows } from "./helpers";

// 通信はすべて偽の応答に置き換える。有料APIは呼ばない。
const input = buildAnalysisInput(buildDashboard(syntheticRows())!);
const request = buildRequest("claude-haiku-5-5", input);
const goodText = generateMockReport(input);

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "eval-"));
});
afterEach(() => rmSync(directory, { recursive: true }));

function fakeClient(respond: () => Promise<Response>) {
  const fetch = vi.fn<(url: unknown, init?: RequestInit) => Promise<Response>>(respond);
  return { fetch, client: new Anthropic({ apiKey: "dummy", maxRetries: 0, fetch }) };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const message = (text: string, stop_reason = "end_turn") => ({
  type: "message",
  role: "assistant",
  content: [
    { type: "thinking", thinking: "", signature: "x" },
    { type: "text", text },
  ],
  stop_reason,
  usage: { input_tokens: 2000, output_tokens: 1000 },
});

describe("実行と記録", () => {
  it("1回だけ送信し、実費・判定・確認用ファイルを保存する", async () => {
    const { client, fetch } = fakeClient(async () => json(message(goodText)));
    const record = await execute(client, request, input, directory);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(record).toMatchObject({ status: "done", costUsd: 0.0007, raw: goodText });
    expect(record.error).toBeUndefined();
    expect(loadRecords(directory)).toEqual([JSON.parse(JSON.stringify(record))]);
    expect(readdirSync(directory).some((name) => name.endsWith(".md"))).toBe(true);

    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      model: "claude-haiku-5-5",
      max_tokens: 7500,
      output_config: { effort: "medium", format: { type: "json_schema" } },
    });
    expect(body.output_config.format.schema.required).toEqual([
      "summary",
      "highlights",
      "concerns",
      "actions",
    ]);
  });

  it("出力が途中で切れたり拒否されたりした応答は、合格にしない", async () => {
    const { client } = fakeClient(async () => json(message(goodText, "max_tokens")));
    const record = await execute(client, request, input, directory);
    expect(record.error).toContain("max_tokens");
    expect(record.checks?.[0].passed).toBe(false);
  });

  it("APIに拒否されたら費用0で記録し、自動で再試行しない", async () => {
    const { client, fetch } = fakeClient(async () => json({ error: { message: "bad" } }, 400));
    expect(await execute(client, request, input, directory)).toMatchObject({
      status: "rejected",
      costUsd: 0,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(decide(request, loadRecords(directory), false).action).toBe("run");
  });

  it("結果が不明なときは上限額を計上し、次の実行を止める", async () => {
    const { client } = fakeClient(async () => {
      throw new TypeError("network");
    });
    const record = await execute(client, request, input, directory);
    expect(record).toMatchObject({ status: "started", costUsd: maxCost(request) });
    expect(decide(request, loadRecords(directory), false).action).toBe("stop");
  });

  it("APIキーを保存しない", async () => {
    const { client } = fakeClient(async () => json(message(goodText)));
    await execute(client, request, input, directory);
    for (const name of readdirSync(directory)) {
      expect(readFileSync(path.join(directory, name), "utf8")).not.toContain("dummy");
    }
  });
});

describe("再実行と予算", () => {
  const done = (costUsd: number, key = "other"): EvalRecord => ({
    key,
    model: "claude-haiku-5-5",
    startedAt: "",
    status: "done",
    costUsd,
  });

  it("同じ内容なら保存済みの結果を使い、--rerun のときだけ実行する", async () => {
    const { client } = fakeClient(async () => json(message(goodText)));
    await execute(client, request, input, directory);
    const records = loadRecords(directory);
    expect(decide(request, records, false).action).toBe("reuse");
    expect(decide(request, records, true).action).toBe("run");
  });

  it("累計が予算を超える可能性があれば、--rerun でも止める", () => {
    expect(decide(request, [done(0.0999)], true)).toMatchObject({ action: "stop" });
    expect(decide(request, [done(0.05)], false)).toMatchObject({ action: "run" });
  });

  it("候補の2モデルを1回ずつ実行しても、上限額の合計が予算に収まる", () => {
    const sonnet = buildRequest("claude-sonnet-5-5", input);
    expect(maxCost(request) + maxCost(sonnet)).toBeLessThan(0.1);
  });
});

describe("自動判定", () => {
  const results = (text: string) => checkReport(text, input, null).map((check) => check.passed);

  it("必要な数値に触れていれば、すべて合格にする", () => {
    const text =
      "売上は¥17,000（前月比+126.7%）、粗利は8,100円（+125.0%）。食器が前月差+¥4,500と伸びた。";
    expect(results(text)).toEqual(Array(7).fill(true));
  });
  it("符号が逆の数値を見つける", () => {
    expect(results("売上は¥17,000で前月比-126.7%。")[1]).toBe(false);
  });
  it("カテゴリ名だけで、伸びを示す数値がなければ不合格にする", () => {
    expect(results("売上は¥17,000。食器が好調。")).toEqual([
      true, true, true, false, false, false, false,
    ]);
  });
});

describe("文章の矛盾の簡易検査", () => {
  // 甲が+800円、乙が-300円、丙が-100円で、全体は+400円。甲の増加額が全体の増加額を上回る。
  const month = (order_date: string, amounts: Record<string, number>) =>
    Object.entries(amounts).map(([category, revenue]) =>
      sale({ order_date, category: `${category}分類`, revenue }),
    );
  const data = buildAnalysisInput(
    buildDashboard([
      ...month("2026-01-01", { 甲: 100, 乙: 400, 丙: 200 }),
      ...month("2026-02-01", { 甲: 900, 乙: 100, 丙: 100 }),
    ])!,
  );
  const good = "甲分類の増加（+800円）が他カテゴリの減少を補い、全体の増加を牽引しました。";
  const passed = (text: string) => checkConsistency(text, data).map((check) => check.passed);
  const [DEPENDENCY, LARGEST, ATTRIBUTION, EXPLAINED, RANK] = [0, 1, 2, 3, 4];

  it.each([
    "甲分類への依存度が高い状況です。",
    "甲分類が構成比81.8%を占め、依存が強まっています。",
    "依存度が高いのは甲分類です。",
    "甲分類以外への依存度は低い状況です。",
    "構成比が最大のカテゴリは甲分類です。",
    "乙分類（-300円、-75.0%）と丙分類（-100円）は前月を下回りました。",
    "甲分類以外のカテゴリが減少し、甲分類への依存が強まりました。",
  ])("正しい説明は通す: %s", (text) => {
    expect(passed(good + text)).toEqual([true, true, true, true, true]);
  });

  it.each([
    ["意味の逆転（実評価で見つかった誤り）", DEPENDENCY, "甲分類以外への依存度は高い状況です。"],
    ["意味の逆転（言い換え）", DEPENDENCY, "甲分類を除くカテゴリへの依存が課題です。"],
    ["別のカテゴリへの依存", DEPENDENCY, "乙分類への依存度が高い状況です。"],
    ["最大のカテゴリへの依存が低い", DEPENDENCY, "甲分類への依存度は低い状況です。"],
    ["依存先を名指ししていない", DEPENDENCY, "特定カテゴリへの依存が強まっています。"],
    ["最大のカテゴリの取り違え", LARGEST, "構成比が最も高いのは乙分類です。"],
    ["数値の取り違え", ATTRIBUTION, "乙分類は構成比81.8%です。"],
    ["増加の寄与の過小評価", EXPLAINED, "甲分類が売上増加分の大半を占めています。"],
  ])("誤りを見つける: %s", (_, index, text) => {
    const expected = [true, true, true, true, true];
    expected[index] = false;
    expect(passed(good + text)).toEqual(expected);
  });

  it("前月と最大カテゴリが違えば、「最大になった」と書いてよい", () => {
    // この架空データでは、最大が乙分類から甲分類に変わっている。
    expect(passed(`${good}甲分類は構成比が最大のカテゴリ（81.8%）となった。`)[RANK]).toBe(true);
  });

  it("他カテゴリの減少に触れていなければ不合格にする", () => {
    expect(passed("甲分類が+800円と伸び、全体の増加を牽引しました。")[EXPLAINED]).toBe(false);
  });

  it("要約が正しくても、懸念点が矛盾していれば見つける", () => {
    const report = {
      summary: `${good}甲分類への依存度が高い状況です。`,
      highlights: ["甲分類の構成比は81.8%です。"],
      concerns: ["乙分類への依存が課題です。"],
      actions: [],
    };
    expect(passed(JSON.stringify(report))).toEqual([false, true, true, true, true]);
  });

  it("文の形に頼るため、検出できない矛盾がある（人の確認が必要）", () => {
    expect(passed(`${good}売上は乙分類が支えています。`)).toEqual([true, true, true, true, true]);
  });
});

describe("提案の簡易検査", () => {
  // 甲分類が売上の80%を占める。
  const data = buildAnalysisInput(
    buildDashboard([
      sale({ category: "甲分類", revenue: 800 }),
      sale({ category: "乙分類", revenue: 200 }),
    ])!,
  );
  const passed = (high: string) =>
    checkActions(
      JSON.stringify({
        summary: "要約",
        highlights: ["注目"],
        concerns: ["懸念"],
        actions: [
          { priority: "high", action: high },
          { priority: "medium", action: "乙分類の減少要因を調べる。" },
        ],
      }),
      data,
    )
      .slice(0, 2)
      .map((check) => check.passed);

  it.each([
    "乙分類の売上が減少した要因を、商品別に調べる。",
    "甲分類の購入者に、乙分類との組み合わせを提案する。実行前に確認：購入履歴。",
    "甲分類の在庫を確認する。",
    "乙分類を特集し、売上が増加するかを翌月に確かめる。",
  ])("偏りを強めず、効果も断定しない提案は通す: %s", (action) => {
    expect(passed(action)).toEqual([true, true]);
  });

  it.each([
    ["実評価で見つかった、同種商品の再提案", "甲分類の購入者に、甲分類同士の組み合わせを提案するメールを送る。", [false, true]],
    ["最大カテゴリだけの広告", "甲分類の広告を配信する。", [false, true]],
    ["効果の断定", "乙分類を特集する。売上が増加します。", [true, false]],
    ["効果の保証", "乙分類を特集し、確実に売上を伸ばす。", [true, false]],
  ])("見つける: %s", (_, action, expected) => {
    expect(passed(action)).toEqual(expected);
  });

  it("読み取れない応答は合格にしない", () => {
    expect(checkActions("壊れた応答", data).every((check) => !check.passed)).toBe(true);
  });

  it("言い換えは見落とす（人の確認が必要）", () => {
    expect(passed("いちばん売れている商品をもう一度勧める。")).toEqual([true, true]);
  });
});

describe("モックの提案", () => {
  const cases = {
    "2026-01": syntheticRows(),
    "2026-02": syntheticRows(),
    "2026-03": syntheticRows(),
    "2026-04": [
      sale({ order_date: "2026-03-01", category: "終了", revenue: 900 }),
      sale({ order_date: "2026-04-01", category: "継続", revenue: 300 }),
    ],
    "2026-05": [sale({ order_date: "2026-05-01" })],
  };
  it.each(Object.entries(cases))("%s: 依存を強めず、効果を断定せず、確認事項を書く", (month, rows) => {
    const monthly = buildAnalysisInput(buildDashboard(rows, month)!);
    const raw = generateMockReport(monthly);
    const checks = checkConsistency(raw, monthly);
    const actions = checkActions(raw, monthly);
    expect(actions.filter((check) => !check.passed)).toEqual([]);
    expect(checks.find((check) => check.name.includes("順位"))?.passed).toBe(true);
    for (const { action } of JSON.parse(raw).actions) expect(action).toContain("実行前に確認：");
  });
});
