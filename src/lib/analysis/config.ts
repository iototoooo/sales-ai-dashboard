import { getConfig } from "@/lib/auth/config";
import { CLAUDE_MODEL } from "./request";

export type AnalysisConfig =
  | { provider: "mock" }
  | { provider: typeof CLAUDE_MODEL; apiKey: string }
  /** 設定の不足や誤り。モックに切り替えず、利用できないことを表示する。 */
  | { provider: null };

/**
 * 有料APIは ANALYSIS_MODE=claude を明示したときだけ使う。キーがあるだけでは使わない。
 * ログインのないローカルモードでは、自分のPCの開発サーバー（npm run dev）に限る。
 */
export function getAnalysisConfig(
  env: Record<string, string | undefined> = process.env,
): AnalysisConfig {
  const mode = env.ANALYSIS_MODE?.trim() || "mock";
  if (mode === "mock") return { provider: "mock" };

  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  const auth = getConfig(env).mode;
  const allowed = auth === "supabase" || (auth === "local" && env.NODE_ENV === "development");
  return mode === "claude" && apiKey && allowed
    ? { provider: CLAUDE_MODEL, apiKey }
    : { provider: null };
}
