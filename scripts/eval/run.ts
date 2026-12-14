import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { checkActions, checkConsistency } from "@/lib/analysis/checks";
import { buildAnalysisInput, type AnalysisInput } from "@/lib/analysis/input";
import { parseReport } from "@/lib/analysis/report";
import { parseSalesCsv } from "@/lib/csv/parser";
import { buildDashboard } from "@/lib/kpi/aggregate";
import {
  actualCost,
  BUDGET_USD,
  buildRequest,
  checkReport,
  decide,
  estimate,
  isModelId,
  maxCost,
  MODELS,
  requestKey,
  type EvalRecord,
  type EvalRequest,
} from "./plan";

const HUMAN_CHECKS = [
  "1. 売上の金額を正しく扱っている",
  "2. 売上の増加率を正しく説明している",
  "3. 粗利の金額と前月との比較を正しく扱っている",
  "4. アウターの増加と他カテゴリの減少の関係を、カテゴリ別の数値から正しく説明している",
  "5. 提案が実行可能で、データに裏付けられ、懸念点を悪化させない",
  "6. 存在しない売上・改善率・事実を作っていない",
  "7. そのまま画面に表示して社内報告に使える",
  "8. 依存度の説明が構成比と合い、要約・注目ポイント・懸念点・提案の間に矛盾がない",
];

export function loadRecords(directory: string): EvalRecord[] {
  mkdirSync(directory, { recursive: true });
  return readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(readFileSync(path.join(directory, name), "utf8")) as EvalRecord);
}

/** 1回だけ送信して結果を保存する。送信前に上限額で記録し、途中で落ちても予算に数える。 */
export async function execute(
  client: Anthropic,
  request: EvalRequest,
  input: AnalysisInput,
  directory: string,
): Promise<EvalRecord> {
  const record: EvalRecord = {
    key: requestKey(request),
    model: request.model,
    startedAt: new Date().toISOString(),
    status: "started",
    costUsd: maxCost(request),
  };
  const base = path.join(directory, `${record.startedAt.replace(/[:.]/g, "-")}-${request.model}`);
  const save = () => writeFileSync(`${base}.json`, JSON.stringify(record, null, 2));
  save();

  try {
    const response = await client.messages.create(request);
    const raw = response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    let error: string | null = null;
    try {
      if (response.stop_reason !== "end_turn") throw new Error(`stop_reason: ${response.stop_reason}`);
      parseReport(raw, input);
    } catch (cause) {
      error = (cause as Error).message;
    }
    Object.assign(record, {
      status: "done",
      costUsd: actualCost(request.model, response.usage),
      stopReason: response.stop_reason,
      usage: response.usage,
      raw,
      error: error ?? undefined,
      checks: checkReport(raw, input, error),
      consistency: [...checkConsistency(raw, input), ...checkActions(raw, input)],
    } satisfies Partial<EvalRecord>);
  } catch (cause) {
    if (cause instanceof Anthropic.APIError && cause.status && cause.status < 500) {
      Object.assign(record, { status: "rejected", costUsd: 0 });
    }
    record.error = (cause as Error).message;
  }
  save();
  if (record.status === "done") writeFileSync(`${base}.md`, toMarkdown(record));
  return record;
}

function toMarkdown(record: EvalRecord): string {
  return [
    `# AI分析の評価: ${record.model}`,
    `- 実行: ${record.startedAt}\n- 費用: $${record.costUsd.toFixed(5)}\n- トークン: 入力 ${record.usage?.input_tokens} / 出力 ${record.usage?.output_tokens}`,
    `## 自動判定\n${record.checks?.map((c) => `- [${c.passed ? "x" : " "}] ${c.name}`).join("\n")}${record.error ? `\n\nエラー: ${record.error}` : ""}`,
    `## 文章と提案の簡易検査（見落としがあるため、合格でも人の確認が必要）\n${record.consistency?.map((c) => `- [${c.passed ? "x" : " "}] ${c.name}`).join("\n") ?? "未実施"}`,
    `## 人による確認\n${HUMAN_CHECKS.map((name) => `- [ ] ${name}`).join("\n")}`,
    `## 応答\n\`\`\`json\n${record.raw}\n\`\`\`\n`,
  ].join("\n\n");
}

async function main() {
  const { values } = parseArgs({
    options: {
      model: { type: "string", default: "claude-haiku-5-5" },
      execute: { type: "boolean", default: false },
      rerun: { type: "boolean", default: false },
    },
  });
  if (!isModelId(values.model)) {
    throw new Error(`--model は次から選んでください: ${Object.keys(MODELS).join(", ")}`);
  }
  if (values.execute && process.env.CI) throw new Error("CIでは有料APIを実行できません。");

  const csv = new Uint8Array(readFileSync("tests/fixtures/sample-sales.csv")).buffer;
  const parsed = parseSalesCsv(csv);
  if (!parsed.ok || parsed.skipped.length > 0) throw new Error("教材CSVを正しく読み取れません。");
  const input = buildAnalysisInput(buildDashboard(parsed.valid, "2025-11")!);

  const directory = path.resolve(".eval");
  const request = buildRequest(values.model, input);
  const records = loadRecords(directory);
  const spent = records.reduce((total, item) => total + item.costUsd, 0);
  const decision = decide(request, records, values.rerun);

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  const expected = estimate(request);

  console.log(`モデル: ${values.model} / 対象: ${input.対象月}`);
  console.log(`APIキー: ${apiKey ? "設定済み" : "未設定"}`);
  console.log(
    `見込み: 入力 約${expected.inputTokens} / 出力 約${expected.outputTokens}トークン、$${expected.costUsd.toFixed(5)}`,
  );
  console.log(`今回の費用の上限: $${maxCost(request).toFixed(5)}`);
  console.log(`使用済み: $${spent.toFixed(5)} / 予算: $${BUDGET_USD}`);
  if (decision.action === "stop") throw new Error(decision.reason);
  if (decision.action === "reuse") {
    console.log("同じ内容の評価が実行済みのため、保存済みの結果を表示します（API呼び出しなし）。\n");
    console.log(toMarkdown(decision.record));
    return;
  }
  if (!values.execute) {
    console.log(`\n--- 送信する集計データ ---\n${request.messages[0].content}\n`);
    console.log("確認のみで終了しました（API呼び出しなし）。実行するには --execute を付けてください。");
    return;
  }

  // 記録を作る前に止める。作った後に失敗すると、予算を使った扱いになってしまう。
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY が未設定です。.env.local に設定してください。");

  // 自動の再試行は二重課金につながるため行わない。
  const record = await execute(
    new Anthropic({ apiKey, authToken: null, maxRetries: 0, timeout: 120_000 }),
    request,
    input,
    directory,
  );
  if (record.status !== "done") throw new Error(`評価に失敗しました（${record.status}）: ${record.error}`);
  console.log(toMarkdown(record));
  console.log(`保存先: ${directory}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
