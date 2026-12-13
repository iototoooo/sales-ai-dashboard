import { changeRate, percent, type Dashboard } from "@/lib/kpi/aggregate";
import { monthLabel, rate, signed, signedYen, yen } from "@/lib/format";

/**
 * AIに渡すデータ。集計済みの値を表示用の文字列にして渡し、AIには計算させない。
 * 顧客IDなど個人に関わる値は含めない。
 */
export function buildAnalysisInput(data: Dashboard) {
  const { current, previous } = data;
  const previousRevenue = new Map(
    data.previousCategories.map((item) => [item.category, item.revenue]),
  );
  // 当月の売上がなくなったカテゴリも、減少の要因として残す。
  const present = new Set(data.categories.map((item) => item.category));
  const categories = [
    ...data.categories,
    ...data.previousCategories
      .filter((item) => !present.has(item.category))
      .map(({ category }) => ({ category, revenue: 0, share: percent(0, current.revenue) })),
  ];
  return {
    対象月: monthLabel(data.month),
    比較月: previous ? monthLabel(previous.month) : "なし",
    売上: {
      当月: yen(current.revenue),
      前月: previous ? yen(previous.revenue) : "—",
      前月差: previous ? signedYen(current.revenue - previous.revenue) : "—",
      前月比: signed(data.change.revenue, "%"),
    },
    粗利: {
      当月: yen(current.grossProfit),
      前月: previous ? yen(previous.grossProfit) : "—",
      前月差: previous ? signedYen(current.grossProfit - previous.grossProfit) : "—",
      前月比: signed(data.change.grossProfit, "%"),
    },
    リピート率: {
      当月: rate(current.repeatRate),
      前月: rate(previous?.repeatRate ?? null),
      前月差: signed(data.change.repeatRate, "pt"),
    },
    カテゴリ別売上: categories.map((item) => ({
      カテゴリ: item.category,
      売上: yen(item.revenue),
      構成比: rate(item.share),
      前月差: previous
        ? signedYen(item.revenue - (previousRevenue.get(item.category) ?? 0))
        : "—",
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
