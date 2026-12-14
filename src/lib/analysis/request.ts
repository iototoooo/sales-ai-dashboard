import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { AnalysisInput } from "./input";
import { ANALYSIS_SYSTEM_PROMPT, buildUserPrompt } from "./prompt";
import { reportSchema } from "./report";

export const CLAUDE_MODEL = "claude-haiku-5-5";

/** 出力の上限は思考分を含む。下の入力上限と合わせ、1回の費用を約0.005 USDに抑える。 */
export const CLAUDE_SETTINGS = { effort: "medium", maxTokens: 8192 } as const;

/** カテゴリが極端に多いCSVで費用が膨らまないよう、送信する集計データの文字数を制限する。 */
const MAX_INPUT_CHARS = 10_000;
export const isTooLarge = (input: AnalysisInput) => buildUserPrompt(input).length > MAX_INPUT_CHARS;

/** アプリと評価スクリプトで同じリクエストを使い、評価した内容と本番の動作をそろえる。 */
export function createRequest<Model extends string>(
  model: Model,
  settings: { effort: "low" | "medium"; maxTokens: number },
  input: AnalysisInput,
) {
  return {
    model,
    max_tokens: settings.maxTokens,
    system: ANALYSIS_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildUserPrompt(input) }],
    output_config: { effort: settings.effort, format: zodOutputFormat(reportSchema) },
  } satisfies Anthropic.MessageCreateParamsNonStreaming;
}
