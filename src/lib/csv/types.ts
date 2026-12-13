/** 正規化済みの売上明細1行。金額は円単位の整数で持つ。 */
export type SaleRow = {
  /** YYYY-MM-DD。時差で月がずれないよう Date 型にはしない。 */
  order_date: string;
  customer_id: string;
  product_name: string;
  category: string;
  sku: string;
  quantity: number;
  /** その行の売上合計（単価ではない） */
  revenue: number;
  /** その行の原価合計（単価ではない） */
  cost: number;
};

export type SkippedRow = {
  /** ヘッダーを1とした行番号 */
  line: number;
  reasons: string[];
  /** 元ファイルの値（ヘッダーと同じ並び） */
  values: string[];
};

export type ParseResult =
  | { ok: false; error: string }
  | {
      ok: true;
      headers: string[];
      valid: SaleRow[];
      skipped: SkippedRow[];
      /** 内容が完全に同じ行の数。正しい注文の可能性もあるため除外せず知らせる。 */
      duplicateRowCount: number;
    };
