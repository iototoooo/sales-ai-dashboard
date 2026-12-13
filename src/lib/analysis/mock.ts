import type { AnalysisInput } from "./input";

/**
 * 有料APIを呼ばずに、集計データを定型文に当てはめた応答を返す。
 * 本物のAIと同じ検証を通すため、JSON文字列で返す。
 */
export function generateMockReport(input: AnalysisInput): string {
  const { 売上: revenue, 粗利: profit, リピート率: repeat } = input;
  const compared = revenue.前月比 !== "—";
  const top = input.カテゴリ別売上[0];
  const last = input.カテゴリ別売上.at(-1);
  const sku = input.SKU数量上位[0];
  if (!top || !last || !sku) {
    return JSON.stringify({
      summary: `${input.対象月}は売上の記録がありません。`,
      highlights: ["対象月の売上明細がありません。"],
      concerns: ["取り込んだCSVに対象月のデータが含まれているか確認が必要です。"],
      actions: [
        { priority: "high", action: "対象月を含む期間でCSVを出力し直し、再度取り込む。" },
        { priority: "medium", action: "売上がない月であれば、その理由を社内で確認する。" },
      ],
    });
  }

  return JSON.stringify({
    summary:
      `${input.対象月}の売上は${revenue.当月}` +
      (compared ? `（前月比${revenue.前月比}）` : "（前月との比較は不可）") +
      `、粗利は${profit.当月}でした。カテゴリ別では${top.カテゴリ}が構成比${top.構成比}で最大です。`,
    highlights: [
      `${top.カテゴリ}の売上は${top.売上}で、全体の${top.構成比}を占めます（前月比${top.前月比}）。`,
      `数量の首位は${sku.商品名}（${sku.数量}、売上${sku.売上}）です。`,
      `リピート率は${repeat.当月}（前月差${repeat.前月差}）です。`,
    ],
    concerns: [
      top === last
        ? `売上が${top.カテゴリ}のみに依存しています。`
        : `${last.カテゴリ}は構成比${last.構成比}にとどまります（前月比${last.前月比}）。`,
      `需要が落ちた場合に売上への影響が最も大きいのは${top.カテゴリ}です。`,
    ],
    actions: [
      {
        priority: "high",
        action: `${top.カテゴリ}の購入者へ、${sku.商品名}を組み合わせた着こなし提案のメールを翌月上旬に配信する。`,
      },
      {
        priority: "medium",
        action: `${last.カテゴリ}の商品ページを見直し、${top.カテゴリ}の商品ページに関連商品として掲載する。`,
      },
    ],
  });
}
