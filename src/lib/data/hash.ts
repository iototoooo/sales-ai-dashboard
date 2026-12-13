import { createHash } from "node:crypto";
import type { SaleRow } from "@/lib/csv/types";

/** 改行やBOM、列順の違いに左右されないよう、正規化後の値から計算する。 */
export function hashSales(rows: SaleRow[], skippedCount: number): string {
  const values = rows.map((row) => [
    row.order_date,
    row.customer_id,
    row.product_name,
    row.category,
    row.sku,
    row.quantity,
    row.revenue,
    row.cost,
  ]);
  return createHash("sha256").update(JSON.stringify([skippedCount, values])).digest("hex");
}
