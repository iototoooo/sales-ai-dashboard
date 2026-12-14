import type { AnalysisReport } from "@/lib/analysis/report";
import type { SaleRow } from "@/lib/csv/types";

export type Upload = {
  id: string;
  userId: string;
  filename: string;
  rowCount: number;
  skippedCount: number;
  uploadedAt: string;
};

export type StoredReport = AnalysisReport & { provider: string; generatedAt: string };

export type ReportKey = { uploadId: string; month: string; provider: string };

/**
 * 有料分析の実行制限。費用は最大でも1日あたり約0.1 USD（20回 × 約0.005 USD）。
 * supabase/migrations/0002_analysis_runs.sql の値と対応させる。
 */
export const ANALYSIS_LIMITS = { cooldownMs: 2 * 60_000, perMonthlyReport: 3, perDay: 20 };

/** claimed: 実行してよい / busy: 実行中か直前に実行済み / limit: 回数の上限 */
export type ClaimResult = "claimed" | "busy" | "limit";

export type ImportInput = {
  filename: string;
  contentHash: string;
  skippedCount: number;
  rows: SaleRow[];
};

export interface SalesRepository {
  /** id を省略すると最新の取り込みを返す。 */
  findUpload(id?: string): Promise<Upload | null>;
  listRows(upload: Upload): Promise<SaleRow[]>;
  /** 同じ内容が取り込み済みなら保存せず、既存のIDを返す。 */
  importSales(input: ImportInput): Promise<{ uploadId: string; created: boolean }>;
  findReport(key: ReportKey): Promise<StoredReport | null>;
  /** 有料分析の送信前に実行権を取る。同時に呼ばれても1つだけが claimed になる。 */
  claimAnalysis(key: ReportKey): Promise<ClaimResult>;
  saveReport(key: ReportKey, report: AnalysisReport): Promise<void>;
}

/** 外部から渡された値が取り込みIDの形式かを確認する。 */
export const isUploadId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
