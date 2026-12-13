import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { AnalysisInput } from "@/lib/analysis/input";
import { ANALYSIS_SYSTEM_PROMPT, buildUserPrompt } from "@/lib/analysis/prompt";
import { reportSchema } from "@/lib/analysis/report";

/** 評価全体（再実行や別モデルも含む累計）の上限 */
export const BUDGET_USD = 0.1;

// 料金は100万トークンあたりのUSD。2026-12-13に公式の料金ページで確認。
// https://platform.claude.com/docs/en/about-claude/pricing
export const MODELS = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, effort: "medium", maxTokens: 8192 },
  "claude-sonnet-5-5": { input: 2, output: 10, effort: "low", maxTokens: 4096 },
} as const;
export type ModelId = keyof typeof MODELS;

export const isModelId = (value: string): value is ModelId => Object.hasOwn(MODELS, value);

export function buildRequest(model: ModelId, input: AnalysisInput) {
  const { effort, maxTokens } = MODELS[model];
  return {
    model,
    max_tokens: maxTokens,
    system: ANALYSIS_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildUserPrompt(input) }],
    output_config: { effort, format: zodOutputFormat(reportSchema) },
  } satisfies Anthropic.MessageCreateParamsNonStreaming;
}
export type EvalRequest = ReturnType<typeof buildRequest>;

/** 同じ内容のリクエストを見分けるためのキー */
export const requestKey = (request: EvalRequest) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex").slice(0, 16);

const cost = (model: ModelId, inputTokens: number, outputTokens: number) =>
  (inputTokens * MODELS[model].input + outputTokens * MODELS[model].output) / 1_000_000;

/**
 * 費用の上限。入力は「1バイト＝1トークン」と多めに数え、出力は上限まで使う前提にする。
 * 出力の上限には思考分も含まれる。
 */
export const maxCost = (request: EvalRequest) =>
  cost(request.model, Buffer.byteLength(JSON.stringify(request)) + 1000, request.max_tokens);

/**
 * 費用の見込み。入力は「1文字＝1トークン」、出力は思考分を含めて2,500トークンと仮定した概算。
 * 正確なトークン数は実行後の usage で確認する。
 */
const TYPICAL_OUTPUT_TOKENS = 2500;
export function estimate(request: EvalRequest) {
  const inputTokens = JSON.stringify(request).length;
  return {
    inputTokens,
    outputTokens: TYPICAL_OUTPUT_TOKENS,
    costUsd: cost(request.model, inputTokens, TYPICAL_OUTPUT_TOKENS),
  };
}

export const actualCost = (model: ModelId, usage: Anthropic.Usage) =>
  cost(
    model,
    // キャッシュは使わない設定だが、使われた場合も高い方の単価（2倍）で数える。
    usage.input_tokens +
      2 * ((usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)),
    usage.output_tokens,
  );

export type EvalRecord = {
  key: string;
  model: ModelId;
  startedAt: string;
  /**
   * started: 送信後に結果を確認できていない（課金された可能性があるため上限額で計上）
   * rejected: APIに拒否された（課金なし） / done: 応答を受信
   */
  status: "started" | "rejected" | "done";
  costUsd: number;
  stopReason?: string | null;
  usage?: Anthropic.Usage;
  raw?: string;
  error?: string;
  checks?: Check[];
};

export type Decision =
  | { action: "run" }
  | { action: "reuse"; record: EvalRecord }
  | { action: "stop"; reason: string };

/** 過去の記録から、実行・再利用・中止のどれにするかを決める。 */
export function decide(request: EvalRequest, records: EvalRecord[], rerun: boolean): Decision {
  const key = requestKey(request);
  const same = records.filter((item) => item.key === key && item.status !== "rejected");
  const done = same.findLast((item) => item.status === "done");
  if (!rerun && done) return { action: "reuse", record: done };
  if (!rerun && same.length > 0) {
    return {
      action: "stop",
      reason: "前回の実行結果を確認できていません。課金状況を確認し、必要なら --rerun を付けてください。",
    };
  }
  const spent = records.reduce((total, item) => total + item.costUsd, 0);
  if (spent + maxCost(request) > BUDGET_USD) {
    return {
      action: "stop",
      reason: `予算を超える可能性があります（使用済み $${spent.toFixed(4)} ＋ 今回の上限 $${maxCost(request).toFixed(4)} > $${BUDGET_USD}）。`,
    };
  }
  return { action: "run" };
}

export type Check = { name: string; passed: boolean };

/** 機械的に判定できる観点。文章の妥当性は結果ファイルの確認欄で人が判断する。 */
export function checkReport(raw: string, input: AnalysisInput, error: string | null): Check[] {
  const text = raw.normalize("NFKC");
  const known = JSON.stringify(input).normalize("NFKC");
  const driver = [...input.カテゴリ別売上].sort(
    (a, b) => yenValue(b.前月差) - yenValue(a.前月差),
  )[0];
  // 符号付きの割合は、向きも含めて集計データと一致する必要がある。
  const signed = text.match(/[+\-−][\d,.]+(?:%|pt)/g) ?? [];
  return [
    { name: "JSON形式と必須項目が正しく、集計にない数値を含まない", passed: error === null },
    {
      name: "増減の符号が集計データと一致する",
      passed: signed.every((figure) => known.includes(figure.replace("−", "-"))),
    },
    mention("売上", [input.売上.当月]),
    mention("売上の前月比", [input.売上.前月比]),
    mention("粗利", [input.粗利.当月]),
    mention("粗利の前月との比較", [input.粗利.前月比, input.粗利.前月差, input.粗利.前月]),
    {
      name: `最も伸びたカテゴリ（${driver.カテゴリ}）と、その伸びを示す数値（${driver.前月差} / ${driver.前月比}）に触れている`,
      passed:
        text.includes(driver.カテゴリ) &&
        (includes(text, driver.前月差) || includes(text, driver.前月比)),
    },
  ];

  function mention(label: string, figures: string[]): Check {
    return {
      name: `${label}（${figures.join(" / ")}）に触れている`,
      passed: figures.some((figure) => includes(text, figure)),
    };
  }
}

const yenValue = (value: string) => Number(value.replace(/[^\d-]/g, "")) || 0;
/** 「¥8,100」と「8,100円」のどちらの表記でも見つける。 */
const includes = (text: string, figure: string) => text.includes(figure.replace(/^[+-]?¥?/, ""));
