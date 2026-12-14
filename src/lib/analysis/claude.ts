import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { AnalysisInput } from "./input";
import { AnalysisError } from "./report";
import { CLAUDE_MODEL, CLAUDE_SETTINGS, createRequest } from "./request";

/** 画面の実行時間の上限（page.tsx の maxDuration）より短くする。 */
const TIMEOUT_MS = 45_000;

/** Claude APIを1回だけ呼び、応答の文字列を返す。内容の検証は parseReport で行う。 */
export async function generateClaudeReport(input: AnalysisInput, apiKey: string): Promise<string> {
  // 自動の再試行は二重課金につながるため行わない。
  const client = new Anthropic({ apiKey, authToken: null, maxRetries: 0, timeout: TIMEOUT_MS });
  let response: Anthropic.Message;
  try {
    response = await client.messages.create(createRequest(CLAUDE_MODEL, CLAUDE_SETTINGS, input));
  } catch (error) {
    throw toAnalysisError(error);
  }
  if (response.stop_reason !== "end_turn") {
    console.error("AIの応答が完了しませんでした", { stopReason: response.stop_reason });
    throw new AnalysisError("AIが分析を完了できなかったため、結果を表示しません。");
  }
  return response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

function toAnalysisError(error: unknown): unknown {
  if (!(error instanceof Anthropic.APIError)) return error;
  // 送信内容やヘッダーを残さないよう、種類と番号だけを記録する。
  console.error("Claude APIの呼び出しに失敗しました", {
    type: error.constructor.name,
    status: error.status,
    requestId: error.requestID,
  });
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new AnalysisError("AIの応答が時間内に返りませんでした。時間をおいて再度お試しください。");
  }
  if (error.status === undefined || error.status === 429 || error.status >= 500) {
    return new AnalysisError("AIサービスに接続できないか、混み合っています。時間をおいて再度お試しください。");
  }
  return new AnalysisError("AIサービスの設定に問題があります。管理者に連絡してください。");
}
