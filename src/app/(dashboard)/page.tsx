import { AnalysisPanel } from "@/components/analysis-panel";
import { CategoryChart, TrendChart } from "@/components/charts";
import { KpiCard } from "@/components/kpi-card";
import { MonthSelect } from "@/components/month-select";
import { findConcerns } from "@/lib/analysis/checks";
import { getAnalysisConfig } from "@/lib/analysis/config";
import { buildAnalysisInput } from "@/lib/analysis/input";
import { keyFigures } from "@/lib/analysis/key-figures";
import { requireSession } from "@/lib/auth/session";
import { isUploadId } from "@/lib/data/types";
import { monthLabel, rate, signed, yen } from "@/lib/format";
import { ALL_PERIOD, buildDashboard } from "@/lib/kpi/aggregate";

/** Server Action（AI分析）の実行時間の上限（秒）。APIのタイムアウト45秒より長くする。 */
export const maxDuration = 60;

export default async function DashboardPage({ searchParams }: PageProps<"/">) {
  const { repository, userId } = await requireSession();
  const params = await searchParams;
  const uploadId = isUploadId(params.upload) ? params.upload : undefined;
  const month = typeof params.month === "string" ? params.month : undefined;

  const upload = await repository.findUpload(uploadId);
  const data = upload && buildDashboard(await repository.listRows(upload), month);
  if (!upload || !data) {
    return (
      <p className="card text-sm text-slate-600">
        {uploadId
          ? "指定されたデータが見つかりません。"
          : "CSVを取り込むと、ここに集計結果が表示されます。"}
      </p>
    );
  }
  // 分析コメントは月次報告用のため、全期間の表示では扱わない。
  const { provider } = getAnalysisConfig();
  const report =
    data.month === ALL_PERIOD || provider === null
      ? null
      : await repository.findReport({
          uploadId: upload.id,
          month: data.month,
          provider,
        });
  const input = buildAnalysisInput(data);
  const { current, change, total } = data;
  const isAll = data.month === ALL_PERIOD;
  const isFirstMonth = !isAll && data.previous === null;
  const repeatNote = isAll
    ? `購入者${total.customers}人中、${total.repeatCustomers}人が2ヶ月以上で購入`
    : `当月の購入者${current.customers}人中、${current.repeatCustomers}人が過去の月にも購入` +
      (isFirstMonth ? "（データの最初の月は、過去の購入歴がないため0%になります）" : "") +
      `。全期間では${rate(total.repeatRate)}（${total.repeatCustomers}/${total.customers}人）`;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-brand-navy">{monthLabel(data.month)}の実績</h2>
          <p className="text-sm break-all text-slate-600">
            {upload.filename}（{upload.rowCount.toLocaleString("ja-JP")}行）
          </p>
        </div>
        <MonthSelect
          month={data.month}
          months={data.months.map((item) => item.month)}
          uploadId={uploadId}
        />
      </div>

      {upload.skippedCount > 0 && (
        <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          ⚠ このCSVでは{upload.skippedCount}
          行をスキップしています。以下の数値にスキップ行は含まれません。
        </p>
      )}

      <section aria-label="主要KPI" className="grid gap-4 md:grid-cols-3">
        <KpiCard
          label="売上"
          value={yen(current.revenue)}
          change={change.revenue}
          changeText={signed(change.revenue, "%")}
        />
        <KpiCard
          label="粗利"
          value={yen(current.grossProfit)}
          change={change.grossProfit}
          changeText={signed(change.grossProfit, "%")}
        />
        <KpiCard
          label="リピート率"
          value={rate(current.repeatRate)}
          change={change.repeatRate}
          changeText={signed(change.repeatRate, "pt")}
          note={repeatNote}
        />
      </section>

      <section className="card space-y-4">
        <h3 className="card-title">月次推移</h3>
        <TrendChart
          data={data.months.map(({ month, revenue, grossProfit }) => ({
            month,
            revenue,
            grossProfit,
          }))}
        />
        <details className="text-sm">
          <summary className="cursor-pointer text-brand-navy">数値を表で確認する</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>月</th>
                  <th>売上</th>
                  <th>粗利</th>
                  <th>数量</th>
                  <th>購入者数</th>
                  <th>リピート率</th>
                </tr>
              </thead>
              <tbody>
                {data.months.map((item) => (
                  <tr key={item.month}>
                    <th scope="row" className="whitespace-nowrap">{monthLabel(item.month)}</th>
                    <td>{yen(item.revenue)}</td>
                    <td>{yen(item.grossProfit)}</td>
                    <td>{item.quantity.toLocaleString("ja-JP")}</td>
                    <td>{item.customers.toLocaleString("ja-JP")}</td>
                    <td>{rate(item.repeatRate)}</td>
                  </tr>
                ))}
                <tr className="font-bold">
                  <th scope="row">合計</th>
                  <td>{yen(total.revenue)}</td>
                  <td>{yen(total.grossProfit)}</td>
                  <td>{total.quantity.toLocaleString("ja-JP")}</td>
                  <td>{total.customers.toLocaleString("ja-JP")}</td>
                  <td>{rate(total.repeatRate)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card space-y-4">
          <h3 className="card-title">カテゴリ別売上</h3>
          {data.categories.length > 0 ? (
            <CategoryChart data={data.categories} />
          ) : (
            <p className="text-sm text-slate-600">この月の売上はありません。</p>
          )}
        </section>
        <section className="card space-y-4">
          <h3 className="card-title">SKUトップ10（数量順）</h3>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>順位・商品</th>
                  <th>数量</th>
                  <th>売上</th>
                </tr>
              </thead>
              <tbody>
                {data.skus.map((item, index) => (
                  <tr key={item.sku}>
                    <th scope="row">
                      {index + 1}. {item.productName}
                      <span className="block text-xs text-slate-500">{item.sku}</span>
                    </th>
                    <td>{item.quantity.toLocaleString("ja-JP")}</td>
                    <td>{yen(item.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {!isAll && (
        <AnalysisPanel
          key={`${upload.id}-${data.month}`}
          uploadId={upload.id}
          month={data.month}
          figures={keyFigures(input)}
          provider={provider}
          report={report}
          warnings={report ? findConcerns(JSON.stringify(report), input) : []}
          canGenerate={upload.userId === userId}
        />
      )}
    </>
  );
}
