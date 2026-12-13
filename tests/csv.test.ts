import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { parseSalesCsv } from "@/lib/csv/parser";
import { buildSkippedCsv } from "@/lib/csv/skipped-csv";
import { hashSales } from "@/lib/data/hash";
import { bytes, HEADER, parseOk, sale, syntheticRows } from "./helpers";

const row = (overrides: Record<string, string> = {}) => {
  const base: Record<string, string> = {
    order_date: "2026-01-01",
    customer_id: "T1",
    product_name: "テスト商品",
    category: "食器",
    sku: "S-1",
    quantity: "1",
    revenue: "100",
    cost: "50",
    ...overrides,
  };
  return Papa.unparse([HEADER.split(",").map((key) => base[key])]);
};
const parseRow = (overrides: Record<string, string>) => parseOk(`${HEADER}\n${row(overrides)}`);
const errorOf = (text: string) => {
  const result = parseSalesCsv(bytes(text));
  return result.ok ? null : result.error;
};

describe("正常なCSV", () => {
  it("全行を読み取る", () => {
    const rows = syntheticRows();
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({
      order_date: "2026-01-05",
      customer_id: "T1",
      product_name: "テストマグ",
      category: "食器",
      sku: "S-MUG",
      quantity: 2,
      revenue: 3000,
      cost: 1200,
    });
  });

  it("BOM・CRLF・空行・列順の違いを吸収する", () => {
    const text =
      "﻿cost,revenue,quantity,sku,category,product_name,customer_id,order_date\r\n" +
      "50,100,1,S-1,食器,テスト商品,T1,2026-01-01\r\n\r\n";
    const { valid, skipped } = parseOk(text);
    expect(valid).toEqual([sale()]);
    expect(skipped).toEqual([]);
  });

  it.each([
    "Order Date,Customer ID,Product Name,Category,SKU,Quantity,Revenue,Cost",
    "Created at,customer-id,Lineitem name,Product Type,Lineitem sku,Lineitem quantity,REVENUE,cost",
    "注文日,顧客ID,商品名,カテゴリ,品番,数量,売上,原価",
  ])("列名の揺れを正規化する: %s", (header) => {
    expect(parseOk(`${header}\n${row()}`).valid).toEqual([sale()]);
  });

  it.each([
    ["2026/01/05", "2026-01-05"],
    ["2026/1/5", "2026-01-05"],
    ["2024-02-29", "2024-02-29"],
    ["2026-01-31 23:59:59 +0900", "2026-01-31"],
  ])("日付 %s を %s にする", (input, expected) => {
    expect(parseRow({ order_date: input }).valid[0].order_date).toBe(expected);
  });

  it.each([
    ["1,200", 1200],
    ["¥1,200", 1200],
    ["￥１，２００", 1200],
    ["1200円", 1200],
    ["1200.00", 1200],
    ["0", 0],
  ])("金額 %s を %d にする", (input, expected) => {
    expect(parseRow({ revenue: input }).valid[0].revenue).toBe(expected);
  });

  it("カテゴリが空欄なら未分類にする", () => {
    expect(parseRow({ category: "" }).valid[0].category).toBe("未分類");
  });
});

describe("無効な行", () => {
  it.each([
    ["order_date", "", "日付が空欄です"],
    ["order_date", "2026-02-30", "存在しない日付です"],
    ["order_date", "2026-13-01", "存在しない日付です"],
    ["order_date", "01/05/2026", "日付の形式が不正です"],
    ["order_date", "2026-01-31T15:00:00Z", "日付の形式が不正です"],
    ["customer_id", " ", "顧客IDが空欄です"],
    ["product_name", "", "商品名が空欄です"],
    ["sku", "", "SKUが空欄です"],
    ["quantity", "0", "数量は1以上"],
    ["quantity", "1.5", "数量は0以上の整数"],
    ["quantity", "-1", "数量は0以上の整数"],
    ["revenue", "", "売上が空欄です"],
    ["revenue", "-100", "売上は0以上の整数"],
    ["revenue", "100.5", "売上は0以上の整数"],
    ["revenue", "1,20", "売上は0以上の整数"],
    ["revenue", "1e3", "売上は0以上の整数"],
    ["revenue", "99999999999999", "売上が大きすぎます"],
    ["cost", "不明", "原価は0以上の整数"],
    ["cost", "", "原価が空欄です"],
  ])("%s が「%s」の行は理由を付けて除外する", (column, value, reason) => {
    const { valid, skipped } = parseRow({ [column]: value });
    expect(valid).toEqual([]);
    expect(skipped).toHaveLength(1);
    expect(skipped[0].line).toBe(2);
    expect(skipped[0].reasons.join()).toContain(reason);
  });

  it("1行に複数の問題があればすべて知らせ、他の行は取り込む", () => {
    const unquoted = row({ revenue: "1,200" }).replaceAll('"', "");
    const text = [HEADER, row(), "", row({ order_date: "x", cost: "" }), unquoted].join("\n");
    const { valid, skipped } = parseOk(text);
    expect(valid).toHaveLength(1);
    expect(skipped.map((item) => [item.line, item.reasons.length])).toEqual([
      [4, 2],
      [5, 1],
    ]);
    expect(skipped[1].reasons[0]).toContain("列数が一致しません");
  });
});

describe("ファイル全体のエラー", () => {
  it.each([
    ["", "ファイルが空です"],
    [HEADER, "データ行がありません"],
    ["order_date,revenue\n2026-01-01,1", "必須の列が見つかりません: customer_id"],
    [`${HEADER},売上\n${row()},1`, "「revenue」に当たる列が複数あります"],
    [`${HEADER}\n2026-01-01,"T1,a,b,c,1,1,1`, "CSVの構造が壊れています"],
  ])("ケース%#", (text, message) => {
    expect(errorOf(text)).toContain(message);
  });

  it("単価の列を売上として扱わない", () => {
    const header = HEADER.replace("revenue", "Lineitem price");
    expect(errorOf(`${header}\n${row()}`)).toContain("revenue");
  });

  it("Shift-JISは文字化けさせずエラーにする", () => {
    const sjis = new Uint8Array([0x8f, 0xa4, 0x95, 0x69]); // 「商品」
    const result = parseSalesCsv(sjis.buffer);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("UTF-8") });
  });
});

describe("重複とスキップ行CSV", () => {
  it("完全に同じ行は除外せず件数を知らせる", () => {
    const result = parseOk([HEADER, row(), row()].join("\n"));
    expect(result.valid).toHaveLength(2);
    expect(result.duplicateRowCount).toBe(1);
  });

  it("書式だけが違うCSVは同じハッシュ、内容が違えば別のハッシュになる", () => {
    const a = parseRow({ revenue: "1200" }).valid;
    const b = parseRow({ revenue: "¥1,200", order_date: "2026/1/1" }).valid;
    expect(hashSales(a, 0)).toBe(hashSales(b, 0));
    expect(hashSales(a, 0)).not.toBe(hashSales([{ ...a[0], cost: 51 }], 0));
    expect(hashSales(a, 0)).not.toBe(hashSales(a, 1));
  });

  it("元の値と理由を保ち、数式として実行される値を無害化する", () => {
    const csv = buildSkippedCsv(
      ["product_name", "revenue"],
      [{ line: 3, reasons: ["理由A", "理由B"], values: ["=HYPERLINK(1)", "-100"] }],
    );
    expect(csv).toBe(
      "﻿行番号,スキップ理由,product_name,revenue\r\n3,理由A / 理由B,'=HYPERLINK(1),-100",
    );
  });
});
