import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SaleRow } from "@/lib/csv/types";
import {
  ANALYSIS_LIMITS,
  type ReportKey,
  type SalesRepository,
  type StoredReport,
  type Upload,
} from "./types";

type Store = {
  uploads: (Upload & { contentHash: string; rows: SaleRow[] })[];
  reports: (ReportKey & { report: StoredReport })[];
  runs?: (ReportKey & { startedAt: number })[];
};

// 読み込みから保存までを1件ずつ行い、同時の書き込みで記録が失われないようにする。
let writing: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = writing.then(task);
  writing = result.catch(() => {});
  return result;
}

/** ローカル確認専用の保存先。1ファイルのJSONに保存する。 */
export function createLocalRepository(directory: string, userId: string): SalesRepository {
  const file = path.join(directory, "db.json");

  async function load(): Promise<Store> {
    try {
      return JSON.parse(await readFile(file, "utf8")) as Store;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { uploads: [], reports: [] };
      throw error;
    }
  }
  async function save(store: Store) {
    await mkdir(directory, { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify(store));
    await rename(`${file}.tmp`, file);
  }
  const sameKey = (a: ReportKey, b: ReportKey) =>
    a.uploadId === b.uploadId && a.month === b.month && a.provider === b.provider;

  return {
    async findUpload(id) {
      const { uploads } = await load();
      const found = id ? uploads.find((item) => item.id === id) : uploads.at(-1);
      if (!found) return null;
      const { id: uploadId, userId, filename, rowCount, skippedCount, uploadedAt } = found;
      return { id: uploadId, userId, filename, rowCount, skippedCount, uploadedAt };
    },
    async listRows(upload) {
      const { uploads } = await load();
      return uploads.find((item) => item.id === upload.id)?.rows ?? [];
    },
    importSales: ({ filename, contentHash, skippedCount, rows }) => exclusive(async () => {
      const store = await load();
      const existing = store.uploads.find((item) => item.contentHash === contentHash);
      if (existing) return { uploadId: existing.id, created: false };
      const id = randomUUID();
      store.uploads.push({
        id,
        userId,
        filename,
        rowCount: rows.length,
        skippedCount,
        uploadedAt: new Date().toISOString(),
        contentHash,
        rows,
      });
      await save(store);
      return { uploadId: id, created: true };
    }),
    async findReport(key) {
      const { reports } = await load();
      return reports.find((item) => sameKey(item, key))?.report ?? null;
    },
    claimAnalysis: (key) => exclusive(async () => {
      const store = await load();
      const runs = (store.runs ??= []);
      const now = Date.now();
      const same = runs.filter((item) => sameKey(item, key));
      if (same.some((item) => item.startedAt > now - ANALYSIS_LIMITS.cooldownMs)) return "busy";
      const today = runs.filter((item) => item.startedAt > now - 24 * 60 * 60_000);
      if (same.length >= ANALYSIS_LIMITS.perMonthlyReport || today.length >= ANALYSIS_LIMITS.perDay) {
        return "limit";
      }
      runs.push({ ...key, startedAt: now });
      await save(store);
      return "claimed";
    }),
    saveReport: (key, report) => exclusive(async () => {
      const store = await load();
      if (store.reports.some((item) => sameKey(item, key))) return;
      store.reports.push({
        ...key,
        report: { ...report, provider: key.provider, generatedAt: new Date().toISOString() },
      });
      await save(store);
    }),
  };
}
