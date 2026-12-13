import type { AnalysisInput } from "./input";

/**
 * AI分析欄に必ず表示する重要な数値。
 * AIに渡した集計値をそのまま使い、AIの文章に書かれているかどうかには左右されない。
 */
export function keyFigures(input: AnalysisInput) {
  const { 売上: revenue, 粗利: profit, リピート率: repeat } = input;
  return {
    month: input.対象月,
    items: [
      { label: "売上", value: revenue.当月, note: `前月比 ${revenue.前月比}` },
      { label: "粗利", value: profit.当月, note: `前月比 ${profit.前月比}` },
      { label: "リピート率", value: repeat.当月, note: null },
    ],
  };
}

export type KeyFigures = ReturnType<typeof keyFigures>;
