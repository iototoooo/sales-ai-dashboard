import Papa from "papaparse";
import {
  normalizeHeader,
  parseDate,
  parseQuantity,
  parseYen,
  REQUIRED_COLUMNS,
  type Column,
} from "./normalize";
import type { ParseResult, SaleRow, SkippedRow } from "./types";

export const MAX_CSV_BYTES = 3 * 1024 * 1024;
export const UNCATEGORIZED = "未分類";

export function decodeCsv(bytes: ArrayBuffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function parseSalesCsv(bytes: ArrayBuffer): ParseResult {
  if (bytes.byteLength > MAX_CSV_BYTES) {
    return { ok: false, error: "ファイルサイズが上限（3MB）を超えています。" };
  }
  const text = decodeCsv(bytes);
  if (text === null) {
    return {
      ok: false,
      error:
        "文字コードがUTF-8ではありません。Excelの「CSV UTF-8（コンマ区切り）」で保存し直してください。",
    };
  }

  const { data, errors } = Papa.parse<string[]>(text, { delimiter: "," });
  if (errors.length > 0) {
    // 引用符の崩れは以降の行すべてに影響するため、部分的に取り込まない。
    const line = errors[0].row === undefined ? "" : `（${errors[0].row + 1}行目付近）`;
    return { ok: false, error: `CSVの構造が壊れています${line}。引用符を確認してください。` };
  }

  const isBlank = (cells: string[]) => cells.every((cell) => cell.trim() === "");
  const headers = data[0] ?? [];
  if (isBlank(headers)) return { ok: false, error: "ファイルが空です。" };

  const position = new Map<Column, number>();
  for (const [index, header] of headers.entries()) {
    const column = normalizeHeader(header);
    if (!column) continue;
    if (position.has(column)) {
      return { ok: false, error: `「${column}」に当たる列が複数あります。1つにしてください。` };
    }
    position.set(column, index);
  }
  const missing = REQUIRED_COLUMNS.filter((column) => !position.has(column));
  if (missing.length > 0) {
    return { ok: false, error: `必須の列が見つかりません: ${missing.join(", ")}` };
  }

  const valid: SaleRow[] = [];
  const skipped: SkippedRow[] = [];
  data.slice(1).forEach((values, index) => {
    if (isBlank(values)) return;
    const line = index + 2;
    if (values.length !== headers.length) {
      skipped.push({
        line,
        values,
        reasons: [`列数が一致しません（見出し${headers.length}列に対して${values.length}列）`],
      });
      return;
    }
    const result = parseRow((column) => values[position.get(column) ?? -1] ?? "");
    if ("row" in result) valid.push(result.row);
    else skipped.push({ line, values, reasons: result.reasons });
  });

  if (valid.length === 0 && skipped.length === 0) {
    return { ok: false, error: "データ行がありません。" };
  }
  const unique = new Set(valid.map((row) => JSON.stringify(row)));
  return { ok: true, headers, valid, skipped, duplicateRowCount: valid.length - unique.size };
}

function parseRow(cell: (column: Column) => string): { row: SaleRow } | { reasons: string[] } {
  const reasons: string[] = [];
  function read<T>(result: { value: T } | { error: string }, fallback: T): T {
    if ("value" in result) return result.value;
    reasons.push(result.error);
    return fallback;
  }
  function text(column: Column, label: string): string {
    const value = cell(column).trim();
    if (!value) reasons.push(`${label}が空欄です`);
    return value;
  }

  const row: SaleRow = {
    order_date: read(parseDate(cell("order_date")), ""),
    customer_id: text("customer_id", "顧客ID"),
    product_name: text("product_name", "商品名"),
    category: cell("category").trim() || UNCATEGORIZED,
    sku: text("sku", "SKU"),
    quantity: read(parseQuantity(cell("quantity")), 0),
    revenue: read(parseYen(cell("revenue"), "売上"), 0),
    cost: read(parseYen(cell("cost"), "原価"), 0),
  };
  return reasons.length > 0 ? { reasons } : { row };
}
