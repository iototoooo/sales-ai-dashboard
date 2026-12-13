"use client";

import { useState, useTransition } from "react";
import { analyzeMonth } from "@/app/actions";
import type { KeyFigures } from "@/lib/analysis/key-figures";
import type { StoredReport } from "@/lib/data/types";

type Props = {
  uploadId: string;
  month: string;
  /** 集計値。AIの文章とは別に必ず表示する。 */
  figures: KeyFigures;
  report: StoredReport | null;
  canGenerate: boolean;
};

const PRIORITY = { high: "優先度 高", medium: "優先度 中", low: "優先度 低" };

export function AnalysisPanel({ uploadId, month, figures, report, canGenerate }: Props) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function generate() {
    setError(null);
    startTransition(async () => {
      try {
        setError((await analyzeMonth(uploadId, month)).error);
      } catch {
        setError("通信に失敗しました。再度お試しください。");
      }
    });
  }

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="card-title">AI分析コメント（{figures.month}）</h3>
        {report?.provider === "mock" && (
          <span className="rounded bg-amber-100 px-2 py-1 text-xs text-amber-900">
            モック表示（AI未接続・定型文）
          </span>
        )}
        {!report && canGenerate && (
          <button className="button" disabled={pending} onClick={generate}>
            {pending ? "生成中…" : "分析を生成"}
          </button>
        )}
      </div>
      <dl
        aria-label="集計値"
        className="flex flex-wrap gap-x-8 gap-y-1 border-y border-slate-200 py-2 text-sm"
      >
        {figures.items.map((item) => (
          <div key={item.label} className="flex items-baseline gap-2">
            <dt className="text-slate-600">{item.label}</dt>
            <dd>
              <span className="font-semibold text-brand-navy">{item.value}</span>
              {item.note && <span className="ml-1 text-xs text-slate-600">（{item.note}）</span>}
            </dd>
          </div>
        ))}
      </dl>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {!report && !canGenerate && (
        <p className="text-sm text-slate-600">
          この月の分析はまだありません。CSVを取り込んだ担当者が生成できます。
        </p>
      )}
      {report && (
        <div className="space-y-4 text-sm leading-relaxed">
          <p>{report.summary}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <ListBlock title="注目ポイント" items={report.highlights} />
            <ListBlock title="懸念点" items={report.concerns} />
          </div>
          <div>
            <h4 className="font-semibold text-brand-navy">翌月のアクション提案</h4>
            <ul className="mt-2 space-y-2">
              {report.actions.map((item) => (
                <li key={item.action} className="rounded bg-brand-light p-3">
                  <span className="mr-2 font-semibold">[{PRIORITY[item.priority]}]</span>
                  {item.action}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-xs text-slate-600">
            上段の数値は売上データから計算した値です。文章と提案は、内容を人が確認してから社内報告に使ってください。
          </p>
        </div>
      )}
    </section>
  );
}

function ListBlock({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h4 className="font-semibold text-brand-navy">{title}</h4>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
