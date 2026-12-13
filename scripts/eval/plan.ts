import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { AnalysisInput } from "@/lib/analysis/input";
import { ANALYSIS_SYSTEM_PROMPT, buildUserPrompt } from "@/lib/analysis/prompt";
import { reportSchema } from "@/lib/analysis/report";

/** 評価全体（再実行や別モデルも含む累計）の上限 */
export const BUDGET_USD = 0.1;

// 料金は100万トークンあたりのUSD。2026-12-13に公式の料金ページで確認。
// https://platform.claude.com/docs/en/about-claude/pricing
export const MODELS = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, effort: "medium", maxTokens: 8192 },
  "claude-sonnet-5-5": { input: 2, output: 10, effort: "low", maxTokens: 4096 },
} as const;
export type ModelId = keyof typeof MODELS;

export const isModelId = (value: string): value is ModelId => Object.hasOwn(MODELS, value);

export function buildRequest(model: ModelId, input: AnalysisInput) {
  const { effort, maxTokens } = MODELS[model];
  return {
    model,
    max_tokens: maxTokens,
    system: ANALYSIS_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildUserPrompt(input) }],
    output_config: { effort, format: zodOutputFormat(reportSchema) },
  } satisfies Anthropic.MessageCreateParamsNonStreaming;
}
export type EvalRequest = ReturnType<typeof buildRequest>;

/** 同じ内容のリクエストを見分けるためのキー */
export const requestKey = (request: EvalRequest) =>
  createHash("sha256").update(JSON.stringify(request)).digest("hex").slice(0, 16);

const cost = (model: ModelId, inputTokens: number, outputTokens: number) =>
  (inputTokens * MODELS[model].input + outputTokens * MODELS[model].output) / 1_000_000;

/**
 * 費用の上限。入力は「1バイト＝1トークン」と多めに数え、出力は上限まで使う前提にする。
 * 出力の上限には思考分も含まれる。
 */
export const maxCost = (request: EvalRequest) =>
  cost(request.model, Buffer.byteLength(JSON.stringify(request)) + 1000, request.max_tokens);

/**
 * 費用の見込み。入力は「1文字＝1トークン」、出力は思考分を含めて2,500トークンと仮定した概算。
 * 正確なトークン数は実行後の usage で確認する。
 */
const TYPICAL_OUTPUT_TOKENS = 2500;
export function estimate(request: EvalRequest) {
  const inputTokens = JSON.stringify(request).length;
  return {
    inputTokens,
    outputTokens: TYPICAL_OUTPUT_TOKENS,
    costUsd: cost(request.model, inputTokens, TYPICAL_OUTPUT_TOKENS),
  };
}

export const actualCost = (model: ModelId, usage: Anthropic.Usage) =>
  cost(
    model,
    // キャッシュは使わない設定だが、使われた場合も高い方の単価（2倍）で数える。
    usage.input_tokens +
      2 * ((usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)),
    usage.output_tokens,
  );

export type EvalRecord = {
  key: string;
  model: ModelId;
  startedAt: string;
  /**
   * started: 送信後に結果を確認できていない（課金された可能性があるため上限額で計上）
   * rejected: APIに拒否された（課金なし） / done: 応答を受信
   */
  status: "started" | "rejected" | "done";
  costUsd: number;
  stopReason?: string | null;
  usage?: Anthropic.Usage;
  raw?: string;
  error?: string;
  checks?: Check[];
  consistency?: Check[];
};

export type Decision =
  | { action: "run" }
  | { action: "reuse"; record: EvalRecord }
  | { action: "stop"; reason: string };

/** 過去の記録から、実行・再利用・中止のどれにするかを決める。 */
export function decide(request: EvalRequest, records: EvalRecord[], rerun: boolean): Decision {
  const key = requestKey(request);
  const same = records.filter((item) => item.key === key && item.status !== "rejected");
  const done = same.findLast((item) => item.status === "done");
  if (!rerun && done) return { action: "reuse", record: done };
  if (!rerun && same.length > 0) {
    return {
      action: "stop",
      reason: "前回の実行結果を確認できていません。課金状況を確認し、必要なら --rerun を付けてください。",
    };
  }
  const spent = records.reduce((total, item) => total + item.costUsd, 0);
  if (spent + maxCost(request) > BUDGET_USD) {
    return {
      action: "stop",
      reason: `予算を超える可能性があります（使用済み $${spent.toFixed(4)} ＋ 今回の上限 $${maxCost(request).toFixed(4)} > $${BUDGET_USD}）。`,
    };
  }
  return { action: "run" };
}

export type Check = { name: string; passed: boolean };

/** 機械的に判定できる観点。文章の妥当性は結果ファイルの確認欄で人が判断する。 */
export function checkReport(raw: string, input: AnalysisInput, error: string | null): Check[] {
  const text = raw.normalize("NFKC");
  const known = JSON.stringify(input).normalize("NFKC");
  const driver = [...input.カテゴリ別売上].sort(
    (a, b) => yenValue(b.前月差) - yenValue(a.前月差),
  )[0];
  // 符号付きの割合は、向きも含めて集計データと一致する必要がある。
  const signed = text.match(/[+\-−][\d,.]+(?:%|pt)/g) ?? [];
  return [
    { name: "JSON形式と必須項目が正しく、集計にない数値を含まない", passed: error === null },
    {
      name: "増減の符号が集計データと一致する",
      passed: signed.every((figure) => known.includes(figure.replace("−", "-"))),
    },
    mention("売上", [input.売上.当月]),
    mention("売上の前月比", [input.売上.前月比]),
    mention("粗利", [input.粗利.当月]),
    mention("粗利の前月との比較", [input.粗利.前月比, input.粗利.前月差, input.粗利.前月]),
    {
      name: `最も伸びたカテゴリ（${driver.カテゴリ}）と、その伸びを示す数値（${driver.前月差} / ${driver.前月比}）に触れている`,
      passed:
        text.includes(driver.カテゴリ) &&
        (includes(text, driver.前月差) || includes(text, driver.前月比)),
    },
  ];

  function mention(label: string, figures: string[]): Check {
    return {
      name: `${label}（${figures.join(" / ")}）に触れている`,
      passed: figures.some((figure) => includes(text, figure)),
    };
  }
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

const yenValue = (value: string) => Number(value.replace(/[^\d-]/g, "")) || 0;
/** 「¥8,100」と「8,100円」のどちらの表記でも見つける。 */
const includes = (text: string, figure: string) => text.includes(figure.replace(/^[+-]?¥?/, ""));
