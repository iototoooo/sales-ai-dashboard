"use server";

import { redirect } from "next/navigation";
import { getConfig } from "@/lib/auth/config";
import { createSupabaseClient } from "@/lib/auth/session";

export async function login(_: string | null, formData: FormData): Promise<string | null> {
  if (getConfig().mode !== "supabase") return "ログインの設定が完了していません。";
  const client = await createSupabaseClient();
  const { error } = await client.auth.signInWithPassword({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
  });
  if (error) return "ログインできませんでした。メールアドレスとパスワードを確認してください。";
  redirect("/");
}

export async function logout() {
  if (getConfig().mode === "supabase") await (await createSupabaseClient()).auth.signOut();
  redirect("/login");
}
