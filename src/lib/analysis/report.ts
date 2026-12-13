import { z } from "zod";
import type { AnalysisInput } from "./input";

const text = z.string().trim().min(1).max(400);

export const reportSchema = z.object({
  // 指示は200字以内。わずかな超過で有料の再実行にならないよう余裕を持たせる。
  summary: z.string().trim().min(1).max(300),
  highlights: z.array(text).min(1).max(3),
  concerns: z.array(text).min(1).max(2),
  actions: z
    .array(z.object({ priority: z.enum(["high", "medium", "low"]), action: text }))
    .min(2)
    .max(3),
});

export type AnalysisReport = z.infer<typeof reportSchema>;

export class AnalysisError extends Error {}

/** 金額・割合・ポイント・点数の表記を取り出す。増減の符号は文章表現に左右されるため比べない。 */
function extractFigures(value: string): string[] {
  const pattern = /¥\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?\s*(?:[万億]?円|%|ポイント|pt|点|倍|割)/g;
  return (value.normalize("NFKC").match(pattern) ?? []).map((figure) =>
    figure
      .replace(/[\s,]/g, "")
      .replace("ポイント", "pt")
      .replace(/^(\d+)円$/, "¥$1"),
  );
}

/** 集計データに存在しない数値の表記を返す。 */
export function findUngroundedFigures(report: AnalysisReport, input: AnalysisInput): string[] {
  const known = new Set(extractFigures(JSON.stringify(input)));
  const body = [
    report.summary,
    ...report.highlights,
    ...report.concerns,
    ...report.actions.map((item) => item.action),
  ].join("\n");
  return [...new Set(extractFigures(body))].filter((figure) => !known.has(figure));
}

/** AIの応答を検証する。形式の崩れや根拠のない数値があれば保存・表示させない。 */
export function parseReport(raw: string, input: AnalysisInput): AnalysisReport {
  let json: unknown;
  try {
    // 説明文や ```json が付いた場合に備え、最初の { から最後の } までを読む。
    json = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    throw new AnalysisError("AIの応答がJSON形式ではありません。もう一度お試しください。");
  }
  const result = reportSchema.safeParse(json);
  if (!result.success) {
    throw new AnalysisError("AIの応答に必要な項目が揃っていません。もう一度お試しください。");
  }
  const ungrounded = findUngroundedFigures(result.data, input);
  if (ungrounded.length > 0) {
    throw new AnalysisError(
      `集計データにない数値が含まれていたため破棄しました（${ungrounded.join("、")}）。`,
    );
  }
  return result.data;
}
