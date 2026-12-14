import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findConcerns } from "@/lib/analysis/checks";
import { buildAnalysisInput } from "@/lib/analysis/input";
import { keyFigures } from "@/lib/analysis/key-figures";
import { parseReport, type AnalysisReport } from "@/lib/analysis/report";
import { buildDashboard } from "@/lib/kpi/aggregate";
import { fixturePath, parseOk, sale } from "./helpers";

/*
 * 実際のAI応答で見つかった、数値は正しいが不適切な表現の回帰テスト。
 * 教材の数値を公開しないよう、同じ構造の架空データを使う。
 * 検査は決まった言い回ししか見つけられない。合格しても、人による確認が必要。
 */
const RANK = "順位が変わっていない";
const SEASON = "季節に合わない";
const PAST = "実施したか確認できない施策";

/** 甲分類は前月も当月も最大。対象月は11月、施策は12月。 */
const monthly = (month = "11") => {
  const previous = String(Number(month) - 1).padStart(2, "0");
  return buildAnalysisInput(
    buildDashboard([
      sale({ order_date: `2026-${previous}-01`, category: "甲分類", revenue: 400 }),
      sale({ order_date: `2026-${previous}-01`, category: "乙分類", revenue: 300 }),
      sale({ order_date: `2026-${month}-01`, category: "甲分類", revenue: 900 }),
      sale({ order_date: `2026-${month}-01`, category: "乙分類", revenue: 100 }),
    ])!,
  );
};
const base: AnalysisReport = {
  summary: "甲分類の増加が乙分類の減少を補い、全体の増加を牽引しました。",
  highlights: ["甲分類は構成比が最大のカテゴリ（90.0%）である"],
  concerns: ["甲分類への依存度が高い"],
  actions: [
    { priority: "high", action: "乙分類の減少要因を調べる。実行前に確認：在庫。" },
    { priority: "medium", action: "甲分類と乙分類の組み合わせ提案を新たに試す。実行前に確認：在庫。" },
  ],
};
const withAction = (action: string) => ({ ...base, actions: [{ priority: "medium" as const, action }, base.actions[0]] });
const concerns = (report: AnalysisReport, data = monthly()) => findConcerns(JSON.stringify(report), data);

describe("順位の変化", () => {
  it.each(["である", "です", "となっています"])("現在の状態を述べる表現は通す: 最大のカテゴリ%s", (ending) => {
    expect(concerns({ ...base, highlights: [`甲分類は構成比が最大のカテゴリ（90.0%）${ending}`] })).toEqual([]);
  });
  it.each([
    "甲分類は構成比が最大のカテゴリ（90.0%）となった",
    "甲分類が最大になった",
    "甲分類が首位に浮上した",
    "甲分類が売上トップに躍り出た",
  ])("前月も最大なのに順位が上がったとする表現を見つける: %s", (text) => {
    expect(concerns({ ...base, highlights: [text] })).toEqual([expect.stringContaining(RANK)]);
  });
  it("前月を確認できないときも見つける", () => {
    const data = buildAnalysisInput(buildDashboard([sale({ category: "甲分類" })])!);
    expect(concerns({ ...base, highlights: ["甲分類が最大になった"] }, data)).toEqual([
      expect.stringContaining(RANK),
    ]);
  });
  it("「トップスが増加となった」を順位の話と読み違えない", () => {
    expect(concerns({ ...base, highlights: ["トップスが増加となった"] })).toEqual([]);
  });
});

describe("季節性", () => {
  const linen = "乙分類のリネンシャツとのコーディネートを案内する。";
  it("冬の施策で夏向けの素材を無条件に勧めたら見つける", () => {
    expect(concerns(withAction(linen))).toEqual([expect.stringContaining(SEASON)]);
  });
  it("季節の確認事項があれば通し、春夏の施策では問題にしない", () => {
    expect(concerns(withAction(`${linen}実行前に確認：季節に合うか、在庫。`))).toEqual([]);
    expect(concerns(withAction(linen), monthly("05"))).toEqual([]);
  });
  it("夏の施策で冬物を勧めたら見つける", () => {
    expect(concerns(withAction("乙分類とウールセーターの特集を配信する。"), monthly("06"))).toEqual([
      expect.stringContaining(SEASON),
    ]);
  });
});

describe("実施したか確認できない施策", () => {
  it.each([
    "乙分類との組み合わせ提案を見直す。",
    "乙分類のメール配信を継続する。",
    "乙分類の広告を再開する。",
    "引き続き乙分類を紹介する。",
  ])("実施済みを前提にした表現を見つける: %s", (action) => {
    expect(concerns(withAction(action))).toEqual([expect.stringContaining(PAST)]);
  });
  it.each([
    "乙分類との組み合わせ提案を新たに試す。",
    "乙分類のメール配信の実施を検討する。",
    "乙分類の特集を試し、実施後に配信の継続を判断する。",
  ])("これから行う表現は通す: %s", (action) => {
    expect(concerns(withAction(action))).toEqual([]);
  });
});

it("決まった言い回し以外は見落とす（人の確認が必要）", () => {
  expect(concerns({ ...base, highlights: ["甲分類がついに一番の売れ筋へと成長した"] })).toEqual([]);
  expect(concerns(withAction("乙分類の薄手の夏物を案内する。"))).toEqual([]);
  expect(concerns(withAction("いつもの乙分類のおすすめ企画を今月も行う。"))).toEqual([]);
});

// 保存済みの実応答と教材CSVは公開しないため、両方があるPCでだけ実行する。
const response = new URL("../.eval/app-2025-11/response.json", import.meta.url);
const csv = fixturePath("sample-sales.csv");
describe.skipIf(!existsSync(response) || !existsSync(csv))("保存済みの実際のAI応答", () => {
  const load = () => {
    const rows = parseOk(new Uint8Array(readFileSync(csv)).buffer).valid;
    const input = buildAnalysisInput(buildDashboard(rows, "2025-11")!);
    const { content } = JSON.parse(readFileSync(response, "utf8")) as {
      content: { type: string; text?: string }[];
    };
    return { input, raw: content.map((block) => block.text ?? "").join("") };
  };

  it("人が見つけた3つの問題を検出し、それ以外は指摘しない", () => {
    const { input, raw } = load();
    expect(findConcerns(raw, input)).toEqual([
      expect.stringContaining(RANK),
      expect.stringContaining(SEASON),
      expect.stringContaining(PAST),
    ]);
  });
  it("JSON形式と数値の検証は引き続き合格し、画面の数値と文章の数値が一致する", () => {
    const { input, raw } = load();
    const { summary } = parseReport(raw, input);
    for (const { value } of keyFigures(input).items) expect(summary).toContain(value);
  });
});
