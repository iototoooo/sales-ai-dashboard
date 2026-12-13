import { readFileSync } from "node:fs";
import { parseSalesCsv } from "@/lib/csv/parser";
import type { SaleRow } from "@/lib/csv/types";

export const HEADER = "order_date,customer_id,product_name,category,sku,quantity,revenue,cost";

export const bytes = (text: string): ArrayBuffer =>
  new TextEncoder().encode(text).buffer as ArrayBuffer;

export const fixturePath = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);

export function parseOk(input: ArrayBuffer | string) {
  const result = parseSalesCsv(typeof input === "string" ? bytes(input) : input);
  if (!result.ok) throw new Error(result.error);
  return result;
}

export const syntheticRows = (): SaleRow[] =>
  parseOk(readFileSync(fixturePath("synthetic-sales.csv"), "utf8")).valid;

export const sale = (overrides: Partial<SaleRow> = {}): SaleRow => ({
  order_date: "2026-01-01",
  customer_id: "T1",
  product_name: "テスト商品",
  category: "食器",
  sku: "S-1",
  quantity: 1,
  revenue: 100,
  cost: 50,
  ...overrides,
});
