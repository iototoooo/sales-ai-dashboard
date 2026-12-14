import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { reportSchema } from "@/lib/analysis/report";
import type { SaleRow } from "@/lib/csv/types";
import type { SalesRepository } from "./types";

const PAGE_SIZE = 1000;
const UNIQUE_VIOLATION = "23505";

const integer = z.number().int().nonnegative();
const saleRowSchema = z.object({
  order_date: z.string(),
  customer_id: z.string(),
  product_name: z.string(),
  category: z.string(),
  sku: z.string(),
  quantity: integer,
  revenue: integer,
  cost: integer,
});
const uploadSchema = z
  .object({
    id: z.string(),
    user_id: z.string(),
    filename: z.string(),
    row_count: z.number(),
    skipped_count: z.number(),
    uploaded_at: z.string(),
  })
  .transform((row) => ({
    id: row.id,
    userId: row.user_id,
    filename: row.filename,
    rowCount: row.row_count,
    skippedCount: row.skipped_count,
    uploadedAt: row.uploaded_at,
  }));

export function createSupabaseRepository(client: SupabaseClient): SalesRepository {
  return {
    async findUpload(id) {
      const query = client
        .from("uploads")
        .select("id, user_id, filename, row_count, skipped_count, uploaded_at");
      const { data, error } = await (
        id ? query.eq("id", id) : query.order("uploaded_at", { ascending: false }).limit(1)
      ).maybeSingle();
      if (error) throw new Error(`uploads の取得に失敗: ${error.message}`);
      return data ? uploadSchema.parse(data) : null;
    },

    async listRows(upload) {
      // SupabaseのAPIは1回の取得件数に上限があり、超過分は黙って切り捨てられる。
      // 全件を分割取得し、最後に件数を照合して合計値のずれを防ぐ。
      const rows: SaleRow[] = [];
      while (rows.length < upload.rowCount) {
        const { data, error } = await client
          .from("sales_data")
          .select("order_date, customer_id, product_name, category, sku, quantity, revenue, cost")
          .eq("upload_id", upload.id)
          .order("row_no")
          .range(rows.length, rows.length + PAGE_SIZE - 1);
        if (error) throw new Error(`sales_data の取得に失敗: ${error.message}`);
        if (data.length === 0) break;
        rows.push(...z.array(saleRowSchema).parse(data));
      }
      if (rows.length !== upload.rowCount) {
        throw new Error(`明細の件数が一致しません（${rows.length}/${upload.rowCount}件）`);
      }
      return rows;
    },

    async importSales({ filename, contentHash, skippedCount, rows }) {
      const { data, error } = await client
        .rpc("import_sales", {
          p_filename: filename,
          p_content_hash: contentHash,
          p_skipped_count: skippedCount,
          p_rows: rows,
        })
        .single();
      if (error) throw new Error(`取り込みに失敗: ${error.message}`);
      const result = z.object({ result_id: z.string(), created: z.boolean() }).parse(data);
      return { uploadId: result.result_id, created: result.created };
    },

    async findReport({ uploadId, month, provider }) {
      const { data, error } = await client
        .from("reports")
        .select("summary, highlights, concerns, action_items, generated_at")
        .eq("upload_id", uploadId)
        .eq("month", month)
        .eq("provider", provider)
        .maybeSingle();
      if (error) throw new Error(`reports の取得に失敗: ${error.message}`);
      if (!data) return null;
      const report = reportSchema.parse({ ...data, actions: data.action_items });
      return { ...report, provider, generatedAt: String(data.generated_at) };
    },

    async claimAnalysis({ uploadId, month, provider }) {
      const { data, error } = await client.rpc("claim_analysis", {
        p_upload_id: uploadId,
        p_month: month,
        p_provider: provider,
      });
      // 記録できないときは送信させない。
      if (error) throw new Error(`分析の開始を記録できません: ${error.message}`);
      return z.enum(["claimed", "busy", "limit"]).parse(data);
    },

    async saveReport({ uploadId, month, provider }, report) {
      const { error } = await client.from("reports").insert({
        upload_id: uploadId,
        month,
        provider,
        summary: report.summary,
        highlights: report.highlights,
        concerns: report.concerns,
        action_items: report.actions,
      });
      // 同時に生成された場合は、先に保存された結果を使う。
      if (error && error.code !== UNIQUE_VIOLATION) {
        throw new Error(`reports の保存に失敗: ${error.message}`);
      }
    },
  };
}
