import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SaleRow } from "@/lib/csv/types";
import type { ReportKey, SalesRepository, StoredReport, Upload } from "./types";

type Store = {
  uploads: (Upload & { contentHash: string; rows: SaleRow[] })[];
  reports: (ReportKey & { report: StoredReport })[];
};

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
    async importSales({ filename, contentHash, skippedCount, rows }) {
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
    },
    async findReport(key) {
      const { reports } = await load();
      return reports.find((item) => sameKey(item, key))?.report ?? null;
    },
    async saveReport(key, report) {
      const store = await load();
      if (store.reports.some((item) => sameKey(item, key))) return;
      store.reports.push({
        ...key,
        report: { ...report, provider: key.provider, generatedAt: new Date().toISOString() },
      });
      await save(store);
    },
  };
}
