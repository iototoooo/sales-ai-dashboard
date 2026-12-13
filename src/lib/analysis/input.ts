import { changeRate, type Dashboard } from "@/lib/kpi/aggregate";
import { monthLabel, rate, signed, yen } from "@/lib/format";

/**
 * AIに渡すデータ。集計済みの値を表示用の文字列にして渡し、AIには計算させない。
 * 顧客IDなど個人に関わる値は含めない。
 */
export function buildAnalysisInput(data: Dashboard) {
  const previousRevenue = new Map(
    data.previousCategories.map((item) => [item.category, item.revenue]),
  );
  return {
    対象月: monthLabel(data.month),
    比較月: data.previous ? monthLabel(data.previous.month) : "なし",
    売上: {
      当月: yen(data.current.revenue),
      前月: data.previous ? yen(data.previous.revenue) : "—",
      前月比: signed(data.change.revenue, "%"),
    },
    粗利: {
      当月: yen(data.current.grossProfit),
      前月: data.previous ? yen(data.previous.grossProfit) : "—",
      前月比: signed(data.change.grossProfit, "%"),
    },
    リピート率: {
      当月: rate(data.current.repeatRate),
      前月: rate(data.previous?.repeatRate ?? null),
      前月差: signed(data.change.repeatRate, "pt"),
    },
    カテゴリ別売上: data.categories.map((item) => ({
      カテゴリ: item.category,
      売上: yen(item.revenue),
      構成比: rate(item.share),
      前月比: signed(changeRate(item.revenue, previousRevenue.get(item.category)), "%"),
    })),
    SKU数量上位: data.skus.map((item) => ({
      商品名: item.productName,
      SKU: item.sku,
      数量: `${item.quantity}点`,
      売上: yen(item.revenue),
    })),
  };
}

export type AnalysisInput = ReturnType<typeof buildAnalysisInput>;
