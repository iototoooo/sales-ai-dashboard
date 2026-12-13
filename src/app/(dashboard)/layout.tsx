import { logout } from "@/app/login/actions";
import { UploadPanel } from "@/components/upload-panel";
import { requireSession } from "@/lib/auth/session";

// 取り込み結果が月の切り替えで消えないよう、アップロード欄はレイアウト側に置く。
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  return (
    <>
      <header className="bg-brand-navy text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
          <h1 className="text-lg font-bold">売上分析ダッシュボード</h1>
          <div className="flex min-w-0 items-center gap-3 text-sm">
            <span className="truncate">{session.label}</span>
            {!session.isLocal && (
              <form action={logout}>
                <button className="cursor-pointer whitespace-nowrap underline">ログアウト</button>
              </form>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6">
        <UploadPanel />
        {children}
      </main>
    </>
  );
}
