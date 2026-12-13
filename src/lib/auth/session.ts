import "server-only";
import path from "node:path";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createLocalRepository } from "@/lib/data/local-repository";
import { createSupabaseRepository } from "@/lib/data/supabase-repository";
import type { SalesRepository } from "@/lib/data/types";
import { getConfig } from "./config";

export type Session = {
  userId: string;
  label: string;
  isLocal: boolean;
  repository: SalesRepository;
};

const LOCAL_USER = "local-user";

export async function createSupabaseClient() {
  const config = getConfig();
  if (config.mode !== "supabase") throw new Error("Supabaseの環境変数が設定されていません");
  const store = await cookies();
  return createServerClient(config.url, config.key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll(items) {
        try {
          items.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // 画面の描画中はCookieを書けない。セッションの更新は proxy.ts が行う。
        }
      },
    },
  });
}

/** ログイン中のユーザーを返す。画面と Server Action の両方で必ず確認に使う。 */
export async function getSession(): Promise<Session | null> {
  const config = getConfig();
  if (config.mode === "unconfigured") return null;
  if (config.mode === "local") {
    const directory = path.join(/*turbopackIgnore: true*/ process.cwd(), ".local-data");
    return {
      userId: LOCAL_USER,
      label: "ローカル確認用",
      isLocal: true,
      repository: createLocalRepository(directory, LOCAL_USER),
    };
  }
  const client = await createSupabaseClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return {
    userId: data.user.id,
    label: data.user.email ?? "ログイン中",
    isLocal: false,
    repository: createSupabaseRepository(client),
  };
}

export async function requireSession(): Promise<Session> {
  return (await getSession()) ?? redirect("/login");
}
