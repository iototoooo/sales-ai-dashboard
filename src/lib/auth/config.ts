export type AppConfig =
  | { mode: "local" }
  | { mode: "supabase"; url: string; key: string }
  | { mode: "unconfigured" };

/**
 * ログイン不要のローカルモードは、明示的に指定したときだけ有効にする。
 * Vercel上では指定されていても無効にし、設定漏れの場合は閲覧を拒否する。
 */
export function getConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  if (env.APP_MODE === "local" && !env.VERCEL) return { mode: "local" };
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  return url && key ? { mode: "supabase", url, key } : { mode: "unconfigured" };
}
