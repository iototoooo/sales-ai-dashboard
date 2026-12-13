"use client";

export default function DashboardError() {
  return (
    <div role="alert" className="card space-y-3">
      <p className="font-semibold text-red-700">データを表示できませんでした。</p>
      <p className="text-sm text-slate-600">
        数値の正確性を確認できない場合も、誤った集計を避けるため表示を中止します。
      </p>
      <button className="button" onClick={() => window.location.reload()}>
        再読み込み
      </button>
    </div>
  );
}
