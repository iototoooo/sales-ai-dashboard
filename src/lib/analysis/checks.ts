import type { AnalysisInput } from "./input";
import { reportSchema } from "./report";

export type Check = { name: string; passed: boolean };

/** 符号付きの割合が、増減の向きも含めて集計データと一致するか。 */
export function checkSigns(raw: string, input: AnalysisInput): Check {
  const known = JSON.stringify(input).normalize("NFKC");
  const signed = raw.normalize("NFKC").match(/[+\-−][\d,.]+(?:%|pt)/g) ?? [];
  return {
    name: "増減の符号が集計データと一致する",
    passed: signed.every((figure) => known.includes(figure.replace("−", "-"))),
  };
}

/**
 * 数値は正しくても意味が逆、という誤りを探す簡易検査。
 * 文の形に頼るため見落としや誤検知がある。正確性の保証ではなく、人の確認を補助するもの。
 */
export function checkConsistency(raw: string, input: AnalysisInput): Check[] {
  const rows = input.カテゴリ別売上;
  const top = input.売上構成比が最大のカテゴリ.カテゴリ;
  const names = new RegExp(
    rows
      .map((row) => row.カテゴリ.normalize("NFKC"))
      .sort((a, b) => b.length - a.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|") || "(?!)",
    "g",
  );
  const sentences = raw.normalize("NFKC").split(/[。\n"]/);

  /** 文中の位置から見て、直前に出てきたカテゴリ。「X以外」「Xを除く」は除外として扱う。 */
  const before = (sentence: string, index: number) => {
    const found = [...sentence.slice(0, index).matchAll(names)].at(-1);
    if (!found) return null;
    const rest = sentence.slice(found.index + found[0].length);
    return { name: found[0], excluded: /^(?:以外|を除|のほか|の他)/.test(rest) };
  };

  const dependency = sentences.every((sentence) =>
    [...sentence.matchAll(/依存|偏り|偏って/g)].every((match) => {
      const target =
        before(sentence, match.index) ??
        // 「依存度が高いのはX」のように、後ろで名指しする形
        { name: sentence.slice(match.index).match(names)?.[0] ?? "", excluded: false };
      const isTop = top.includes(target.name) && !target.excluded;
      const low = /^(?:依存)?度?[はがも](?:比較的|相対的に)?低い/.test(sentence.slice(match.index));
      return low ? target.name !== "" && !isTop : isTop;
    }),
  );

  const largest = sentences
    .filter((sentence) => /構成比/.test(sentence) && /最大|最も(?:高|大き)|首位/.test(sentence))
    .every((sentence) => top.includes(sentence.match(names)?.[0] ?? ""));

  // カテゴリ固有の数値が、別のカテゴリの説明に使われていないか。
  const attribution = sentences.every((sentence) =>
    [...sentence.matchAll(/¥?[\d,]+(?:\.\d+)?(?:円|%)?/g)].every((match) => {
      const figure = plain(match[0]);
      const owners = rows.filter((row) =>
        [row.売上, row.構成比, row.前月差, row.前月比].some((value) => plain(value) === figure),
      );
      const subject = before(sentence, match.index);
      if (!/[¥円%]/.test(match[0]) || owners.length === 0 || !subject || subject.excluded) return true;
      return owners.some((row) => row.カテゴリ.normalize("NFKC") === subject.name);
    }),
  );

  const change = input.売上増減の内訳;
  const offset =
    typeof change !== "string" &&
    change.増加したカテゴリ.length > 0 &&
    change.減少したカテゴリ.length > 0;
  const explained =
    !offset ||
    (sentences.some(
      (sentence) =>
        /減|下回|落ち込|マイナス|相殺/.test(sentence) &&
        (/他の?カテゴリ|ほかのカテゴリ|以外/.test(sentence) ||
          change.減少したカテゴリ.some((name) => sentence.includes(name.normalize("NFKC")))),
    ) &&
      !sentences.some((sentence) => /増加[^、]*(?:大半|大部分|ほとんど)/.test(sentence)));

  return [
    { name: "依存度の説明が、構成比が最大のカテゴリを指している", passed: dependency },
    { name: "構成比が最大のカテゴリを取り違えていない", passed: largest },
    { name: "カテゴリ固有の数値を、別のカテゴリの説明に使っていない", passed: attribution },
    { name: "増加と減少のカテゴリがあるとき、減少にも触れ、増加の寄与を過小に書いていない", passed: explained },
  ];
}

/** 提案の簡易検査。商品名だけの提案や言い換えは見落とすため、採否は人が判断する。 */
export function checkActions(raw: string, input: AnalysisInput): Check[] {
  let actions: { priority: string; action: string }[] = [];
  try {
    const report = reportSchema.safeParse(JSON.parse(raw));
    if (report.success) actions = report.data.actions;
  } catch {
    // 読み取れない応答は、下で不合格にする。
  }
  const top = input.売上構成比が最大のカテゴリ.カテゴリ;
  const others = input.カテゴリ別売上.map((row) => row.カテゴリ).filter((name) => !top.includes(name));
  const mentions = (text: string, names: string[]) => names.some((name) => text.includes(name));

  const concentrates = actions.some(
    ({ priority, action }) =>
      priority === "high" &&
      others.length > 0 &&
      mentions(action, top) &&
      !mentions(action, others) &&
      !/他の?カテゴリ|ほかのカテゴリ|以外/.test(action) &&
      /提案|訴求|メール|販促|広告|キャンペーン|クーポン|露出|拡販|特集/.test(action),
  );
  const promises = actions.some(({ action }) =>
    /必ず|確実に|(?:向上|増加|改善|拡大|回復)(?:します|させます|する(?!か|よう|ため|こと)|が見込|が期待|につなが)/.test(
      action,
    ),
  );
  return [
    {
      name: "最優先の提案が、構成比が最大のカテゴリだけの販促になっていない",
      passed: actions.length > 0 && !concentrates,
    },
    { name: "提案が効果を断定していない", passed: actions.length > 0 && !promises },
  ];
}

/** 「+¥8,100」「8,100円」を同じ形にそろえる。 */
const plain = (value: string) =>
  value.normalize("NFKC").replace(/[+\-,¥円]/g, "") + (/[¥円]/.test(value) ? "円" : "");

/** 合格しなかった検査の名前を返す。画面で確認を促すために使い、正しさの保証には使わない。 */
export function findConcerns(raw: string, input: AnalysisInput): string[] {
  return [checkSigns(raw, input), ...checkConsistency(raw, input), ...checkActions(raw, input)]
    .filter((check) => !check.passed)
    .map((check) => check.name);
}
