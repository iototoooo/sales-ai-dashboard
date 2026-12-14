"use server";

import { revalidatePath } from "next/cache";
import { generateClaudeReport } from "@/lib/analysis/claude";
import { getAnalysisConfig } from "@/lib/analysis/config";
import { generateReport } from "@/lib/analysis/generate";
import { buildAnalysisInput } from "@/lib/analysis/input";
import { AnalysisError } from "@/lib/analysis/report";
import { isTooLarge } from "@/lib/analysis/request";
import { getSession } from "@/lib/auth/session";
import { MAX_CSV_BYTES, parseSalesCsv } from "@/lib/csv/parser";
import type { SkippedRow } from "@/lib/csv/types";
import { hashSales } from "@/lib/data/hash";
import { isUploadId } from "@/lib/data/types";
import { ALL_PERIOD, buildDashboard } from "@/lib/kpi/aggregate";

export type UploadResult =
  | { status: "error"; message: string; headers?: string[]; skipped?: SkippedRow[] }
  | {
      status: "created" | "duplicate";
      uploadId: string;
      validCount: number;
      duplicateRowCount: number;
      headers: string[];
      skipped: SkippedRow[];
    };

const LOGIN_REQUIRED = "ログインの有効期限が切れました。再度ログインしてください。";

const CLAIM_REFUSED = {
  busy: "この月の分析は実行中か、直前に実行されています。2分ほど待ってから画面を更新してください。",
  limit: "分析の実行回数が上限に達しました。費用を抑えるため、これ以上は実行できません。管理者に連絡してください。",
};

export async function uploadCsv(formData: FormData): Promise<UploadResult> {
  try {
    const session = await getSession();
    if (!session) return { status: "error", message: LOGIN_REQUIRED };

    const file = formData.get("file");
    if (!(file instanceof File) || !/\.csv$/i.test(file.name)) {
      return { status: "error", message: "CSVファイル（.csv）を選択してください。" };
    }
    if (file.size > MAX_CSV_BYTES) {
      return { status: "error", message: "ファイルサイズが上限（3MB）を超えています。" };
    }

    const parsed = parseSalesCsv(await file.arrayBuffer());
    if (!parsed.ok) return { status: "error", message: parsed.error };
    const { valid, skipped, headers, duplicateRowCount } = parsed;
    if (valid.length === 0) {
      return {
        status: "error",
        message: "取り込める行がありませんでした。スキップ理由を確認してください。",
        headers,
        skipped,
      };
    }

    const { uploadId, created } = await session.repository.importSales({
      filename: file.name.slice(-255),
      contentHash: hashSales(valid, skipped.length),
      skippedCount: skipped.length,
      rows: valid,
    });
    revalidatePath("/", "layout");
    return {
      status: created ? "created" : "duplicate",
      uploadId,
      validCount: valid.length,
      duplicateRowCount,
      headers,
      skipped,
    };
  } catch (error) {
    console.error("CSVの取り込みに失敗しました", error);
    return { status: "error", message: "取り込みに失敗しました。時間をおいて再度お試しください。" };
  }
}

export async function analyzeMonth(
  uploadId: string,
  month: string,
): Promise<{ error: string | null }> {
  try {
    const session = await getSession();
    if (!session) return { error: LOGIN_REQUIRED };
    const { repository, userId } = session;

    const upload = isUploadId(uploadId) ? await repository.findUpload(uploadId) : null;
    if (!upload) return { error: "対象のデータが見つかりません。" };
    if (upload.userId !== userId) return { error: "分析を生成できるのは取り込んだ本人のみです。" };

    const dashboard = buildDashboard(await repository.listRows(upload), month);
    if (!dashboard || dashboard.month !== month || month === ALL_PERIOD) {
      return { error: "対象月のデータがありません。" };
    }

    const config = getAnalysisConfig();
    if (config.provider === null) {
      return { error: "AI分析の設定が完了していないため利用できません。管理者に連絡してください。" };
    }

    const key = { uploadId: upload.id, month, provider: config.provider };
    if (!(await repository.findReport(key))) {
      const input = buildAnalysisInput(dashboard);
      if (config.provider === "mock") {
        await repository.saveReport(key, await generateReport(input));
      } else {
        if (isTooLarge(input)) {
          return { error: "カテゴリの数が多すぎるため分析できません。CSVのカテゴリを整理してください。" };
        }
        const claim = await repository.claimAnalysis(key);
        if (claim !== "claimed") return { error: CLAIM_REFUSED[claim] };
        const { apiKey } = config;
        const report = await generateReport(input, (data) => generateClaudeReport(data, apiKey));
        await repository.saveReport(key, report);
      }
    }
    revalidatePath("/", "layout");
    return { error: null };
  } catch (error) {
    if (error instanceof AnalysisError) return { error: error.message };
    console.error("分析の生成に失敗しました", error);
    return { error: "分析の生成に失敗しました。時間をおいて再度お試しください。" };
  }
}
