export const REQUIRED_COLUMNS = [
  "order_date",
  "customer_id",
  "product_name",
  "sku",
  "quantity",
  "revenue",
  "cost",
] as const;

export const COLUMNS = [...REQUIRED_COLUMNS, "category"] as const;
export type Column = (typeof COLUMNS)[number];

/**
 * 列名の別名。単価を表す列（Lineitem price など）や注文合計（Total）は、
 * 行の売上合計と意味が違うため、あえて revenue に割り当てない。
 */
const ALIASES: Record<Column, string[]> = {
  order_date: ["order_date", "date", "created_at", "注文日", "日付"],
  customer_id: ["customer_id", "customer", "顧客id", "顧客番号"],
  product_name: ["product_name", "product", "lineitem_name", "商品名"],
  category: ["category", "product_type", "カテゴリ", "カテゴリー"],
  sku: ["sku", "lineitem_sku", "商品コード", "品番"],
  quantity: ["quantity", "qty", "lineitem_quantity", "数量"],
  revenue: ["revenue", "sales", "売上", "売上金額"],
  cost: ["cost", "原価", "原価金額"],
};

export function normalizeHeader(header: string): Column | null {
  const key = header
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s\-_]+/g, "_");
  return COLUMNS.find((column) => ALIASES[column].includes(key)) ?? null;
}

type Parsed<T> = { value: T } | { error: string };

/** 日付、または Shopify の「日付 時刻 +0900」形式を YYYY-MM-DD にする。 */
export function parseDate(raw: string): Parsed<string> {
  const text = raw.normalize("NFKC").trim();
  if (!text) return { error: "日付が空欄です" };
  const match =
    /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[ T]\d{2}:\d{2}(?::\d{2})?(?: ?\+09:?00)?)?$/.exec(text);
  if (!match) return { error: `日付の形式が不正です（${raw}）` };
  const [year, month, day] = [Number(match[1]), Number(match[3]), Number(match[4])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const exists =
    year >= 2000 &&
    year <= 2100 &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
  if (!exists) return { error: `存在しない日付です（${raw}）` };
  return { value: date.toISOString().slice(0, 10) };
}

// 合計しても安全な整数の範囲に収まるよう、1行あたりの上限を設ける。
const MAX_AMOUNT = 10_000_000_000;

/** 0以上の整数を読む。空欄を0とみなさない。小数の端数は丸めずエラーにする。 */
function parseInteger(raw: string, label: string, pattern: RegExp): Parsed<number> {
  const text = raw.normalize("NFKC").trim();
  if (!text) return { error: `${label}が空欄です` };
  const body = pattern.exec(text)?.[1];
  if (body === undefined) return { error: `${label}が不正です（${raw}）` };
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.0+)?$/.test(body)) {
    return { error: `${label}は0以上の整数で入力してください（${raw}）` };
  }
  const value = Number(body.replace(/,/g, ""));
  if (value > MAX_AMOUNT) return { error: `${label}が大きすぎます（${raw}）` };
  return { value };
}

export function parseYen(raw: string, label: string): Parsed<number> {
  // NFKCで「￥」は「¥」になる。
  return parseInteger(raw, label, /^¥?\s*(.+?)\s*円?$/);
}

export function parseQuantity(raw: string): Parsed<number> {
  const result = parseInteger(raw, "数量", /^(.+)$/);
  if ("value" in result && result.value < 1) {
    return { error: `数量は1以上で入力してください（${raw}）` };
  }
  return result;
}
