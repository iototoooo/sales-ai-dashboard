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
  saveReport(key: ReportKey, report: AnalysisReport): Promise<void>;
}

/** 外部から渡された値が取り込みIDの形式かを確認する。 */
export const isUploadId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
