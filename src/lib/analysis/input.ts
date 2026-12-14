import { changeRate, percent, type CategorySales, type Dashboard } from "@/lib/kpi/aggregate";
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
  const differences = categories.map((item) => ({
    category: item.category,
    amount: item.revenue - (previousRevenue.get(item.category) ?? 0),
  }));
  const top = largest(categories);
  const previousTop = largest(data.previousCategories);
  return {
    対象月: monthLabel(data.month),
    施策を行う翌月: monthLabel(nextMonth(data.month)),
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
    売上構成比が最大のカテゴリ: {
      カテゴリ: top.map((item) => item.category),
      構成比: rate(top[0]?.share ?? null),
      前月に最大だったカテゴリ:
        previousTop.length > 0 ? previousTop.map((item) => item.category) : "確認できない",
    },
    売上増減の内訳: previous ? explainChange(differences) : "前月のデータがなく比較できない",
    カテゴリ別売上: categories.map((item, index) => ({
      カテゴリ: item.category,
      売上: yen(item.revenue),
      構成比: rate(item.share),
      前月差: previous ? signedYen(differences[index].amount) : "—",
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

/** 売上が最大のカテゴリ。同額なら複数を返す。 */
function largest(categories: CategorySales[]) {
  const max = Math.max(0, ...categories.map((item) => item.revenue));
  return categories.filter((item) => item.revenue > 0 && item.revenue === max);
}

function nextMonth(month: string): string {
  const [year, value] = month.split("-").map(Number);
  return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, "0")}`;
}

/** カテゴリ別の増減と全体の増減の関係。AIに推論させると誤るため、計算して文で渡す。 */
function explainChange(differences: { category: string; amount: number }[]) {
  const up = differences.filter((item) => item.amount > 0);
  const down = differences.filter((item) => item.amount < 0);
  const sum = (items: typeof differences) => items.reduce((total, item) => total + item.amount, 0);
  const total = sum(differences);

  let relation = "すべてのカテゴリが前月と同額";
  if (up.length > 0 && down.length > 0) {
    if (total > 0) {
      relation =
        "増加額の合計は全体の増加額を上回る。その差は、減少したカテゴリによって相殺された分である";
    } else if (total < 0) {
      relation =
        "減少額の合計は全体の減少額を上回る。その差は、増加したカテゴリが補った分である";
    } else {
      relation = "増加と減少が同額で相殺され、全体は前月と同額";
    }
  } else if (up.length > 0) {
    relation = "減少したカテゴリはなく、増加額の合計が全体の増加額と一致する";
  } else if (down.length > 0) {
    relation = "増加したカテゴリはなく、減少額の合計が全体の減少額と一致する";
  }
  return {
    増加したカテゴリ: up.map((item) => item.category),
    増加額の合計: signedYen(sum(up)),
    減少したカテゴリ: down.map((item) => item.category),
    減少額の合計: signedYen(sum(down)),
    全体の前月差: signedYen(total),
    関係: relation,
  };
}

export type AnalysisInput = ReturnType<typeof buildAnalysisInput>;
