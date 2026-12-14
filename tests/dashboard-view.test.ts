import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/(dashboard)/page";
import { generateReport } from "@/lib/analysis/generate";
import { buildAnalysisInput } from "@/lib/analysis/input";
import type { AnalysisReport } from "@/lib/analysis/report";
import { createLocalRepository } from "@/lib/data/local-repository";
import type { SalesRepository } from "@/lib/data/types";
import { buildDashboard } from "@/lib/kpi/aggregate";
import { syntheticRows } from "./helpers";

// 画面全体を描画し、AIの文章に左右されず正しい数値が出ることを確かめる。
const session = vi.hoisted(() => ({ repository: null as unknown }));
vi.mock("@/lib/auth/session", () => ({
  requireSession: async () => ({ userId: "u1", repository: session.repository }),
  getSession: async () => null,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

let directory: string;
let repository: SalesRepository;
let uploadId: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "view-"));
  repository = createLocalRepository(directory, "u1");
  session.repository = repository;
  const input = { filename: "a.csv", contentHash: "h", skippedCount: 0, rows: syntheticRows() };
  uploadId = (await repository.importSales(input)).uploadId;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true });
});

const silent: AnalysisReport = {
  summary: "数値に触れない要約です。",
  highlights: ["注目点です。"],
  concerns: ["懸念点です。"],
  actions: [
    { priority: "high", action: "提案1です。" },
    { priority: "medium", action: "提案2です。" },
  ],
};
const save = (month: string, report = silent, provider = "mock") =>
  repository.saveReport({ uploadId, month, provider }, report);

async function render(month: string) {
  const html = renderToStaticMarkup(
    await DashboardPage({ params: Promise.resolve({}), searchParams: Promise.resolve({ month }) }),
  );
  const text = (value = "") => value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const analysis = html.slice(html.indexOf("AI分析コメント"));
  return {
    html,
    heading: text(analysis.split("</h3>")[0]),
    figures: text(analysis.match(/<dl[^>]*>(.*?)<\/dl>/)?.[1]),
    cards: text(html.match(/<section aria-label="主要KPI"[^>]*>(.*?)<\/section>/)?.[1]),
  };
}

describe("AI分析欄の重要な数値", () => {
  it("AIが粗利などの数値を書かなくても、集計値を表示する", async () => {
    await save("2026-03");
    const { html, heading, figures } = await render("2026-03");
    expect(html).toContain(silent.summary);
    expect(heading).toBe("AI分析コメント（2026年3月）");
    expect(figures).toBe(
      "売上 ¥17,000 （前月比 +126.7%） 粗利 ¥8,100 （前月比 +125.0%） リピート率 66.7%",
    );
  });

  it("分析を生成する前でも表示する", async () => {
    expect((await render("2026-03")).figures).toContain("粗利 ¥8,100");
  });

  it("表示月を変えると、対象年月・数値・AIの文章がその月のものになる", async () => {
    await save("2026-03");
    const february = await render("2026-02");
    expect(february.heading).toBe("AI分析コメント（2026年2月）");
    expect(february.figures).toBe(
      "売上 ¥7,500 （前月比 -25.0%） 粗利 ¥3,600 （前月比 -28.0%） リピート率 50.0%",
    );
    expect(february.html).not.toContain(silent.summary);
  });

  it("比較できない最初の月は、前月比を「—」にする", async () => {
    const { figures } = await render("2026-01");
    expect(figures).toBe("売上 ¥10,000 （前月比 —） 粗利 ¥5,000 （前月比 —） リピート率 0.0%");
  });

  it.each(["2026-01", "2026-02", "2026-03"])("%s のKPIカードと同じ値を使う", async (month) => {
    const { figures, cards } = await render(month);
    const values = figures.match(/¥[\d,]+|[+-]?[\d.]+%/g) ?? [];
    expect(values.length).toBeGreaterThanOrEqual(3);
    for (const value of values) expect(cards).toContain(value);
  });

  it("全期間の表示では、月次の分析欄を出さない", async () => {
    expect((await render("all")).html).not.toContain("AI分析コメント");
  });

  it("KPI・グラフ・SKU表を、分析の有無にかかわらず表示する", async () => {
    const { html } = await render("2026-03");
    for (const title of ["月次推移", "カテゴリ別売上", "SKUトップ10"]) expect(html).toContain(title);
  });

  it("人の確認が必要なことを、文章と一緒に表示する", async () => {
    await save("2026-03");
    expect((await render("2026-03")).html).toContain("人が確認してから社内報告に使ってください");
  });
});

describe("モックと実際のAIの区別", () => {
  const useClaude = () => {
    vi.stubEnv("ANALYSIS_MODE", "claude");
    vi.stubEnv("ANTHROPIC_API_KEY", "SECRET-KEY");
    vi.stubEnv("APP_MODE", "local");
    vi.stubEnv("NODE_ENV", "development");
  };

  it("モックは、生成の前後どちらでもモックと表示する", async () => {
    expect((await render("2026-03")).html).toContain("モック表示（AI未接続・定型文）");
    await save("2026-03");
    const { html } = await render("2026-03");
    expect(html).toContain("モック表示（AI未接続・定型文）");
    expect(html).not.toContain("AIが生成");
  });

  it("AI接続時は、保存済みのモックを表示せず、有料であることを示す", async () => {
    await save("2026-03");
    useClaude();
    const { html } = await render("2026-03");
    expect(html).not.toContain(silent.summary);
    expect(html).toContain("AI分析を生成（有料）");
    expect(html).not.toContain("モック");
  });

  it("AIの結果にはモデル名を表示し、APIキーを含めない", async () => {
    await save("2026-03", silent, "claude-haiku-5-5");
    useClaude();
    const { html } = await render("2026-03");
    expect(html).toContain("AIが生成（claude-haiku-5-5）・要確認");
    expect(html).not.toContain("SECRET-KEY");
  });

  it("設定が不足していれば、モックに切り替えず利用できないと表示する", async () => {
    await save("2026-03");
    vi.stubEnv("ANALYSIS_MODE", "claude");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { html, figures } = await render("2026-03");
    expect(html).toContain("AI分析は設定が完了していないため利用できません");
    expect(html).not.toContain("を生成");
    expect(html).not.toContain(silent.summary);
    expect(figures).toContain("粗利 ¥8,100");
  });

  it("自動検査で矛盾が見つかれば、警告を付けて表示する", async () => {
    const wrong = { ...silent, concerns: ["家具以外への依存度が高い状況です。"] };
    await save("2026-03", wrong);
    expect((await render("2026-03")).html).toContain("自動検査で、次の項目を確認できませんでした");
    await save("2026-02");
    expect((await render("2026-02")).html).not.toContain("構成比が最大のカテゴリを指している");
  });

  it("モックの定型文には警告が出ない", async () => {
    for (const month of ["2026-01", "2026-02", "2026-03"]) {
      const data = buildAnalysisInput(buildDashboard(syntheticRows(), month)!);
      await save(month, await generateReport(data));
      expect((await render(month)).html).not.toContain("自動検査で");
    }
  });
});
