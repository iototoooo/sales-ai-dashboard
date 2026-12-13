"use client";

import { useActionState } from "react";
import { login } from "@/app/login/actions";

const inputClass = "mt-1 w-full rounded border border-slate-300 px-3 py-2";

export function LoginForm() {
  const [error, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
      <label className="block text-sm">
        メールアドレス
        <input className={inputClass} name="email" type="email" autoComplete="email" required />
      </label>
      <label className="block text-sm">
        パスワード
        <input
          className={inputClass}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button className="button w-full" disabled={pending}>
        {pending ? "確認中…" : "ログイン"}
      </button>
    </form>
  );
}
