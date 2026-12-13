import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/(dashboard)/page";
import type { AnalysisReport } from "@/lib/analysis/report";
import { createLocalRepository } from "@/lib/data/local-repository";
import type { SalesRepository } from "@/lib/data/types";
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
afterEach(() => rm(directory, { recursive: true }));

const silent: AnalysisReport = {
  summary: "数値に触れない要約です。",
  highlights: ["注目点です。"],
  concerns: ["懸念点です。"],
  actions: [
    { priority: "high", action: "提案1です。" },
    { priority: "medium", action: "提案2です。" },
  ],
};
const save = (month: string, report = silent) =>
  repository.saveReport({ uploadId, month, provider: "mock" }, report);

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

  it("人の確認が必要なことを、文章と一緒に表示する", async () => {
    await save("2026-03");
    expect((await render("2026-03")).html).toContain("人が確認してから社内報告に使ってください");
  });
});
