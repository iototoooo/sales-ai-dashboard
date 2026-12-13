import Papa from "papaparse";
import type { SkippedRow } from "./types";

/** 表計算ソフトで数式として実行される値を無害化する（負の数値はそのまま）。 */
function escapeFormula(value: string): string {
  const isFormula = /^[=+@\t\r]/.test(value) || (/^-/.test(value) && !/^-[\d,.]+$/.test(value));
  return isFormula ? `'${value}` : value;
}

/** スキップ行を、元の値に行番号と理由を付けたCSVにする。Excel向けにBOMを付ける。 */
export function buildSkippedCsv(headers: string[], skipped: SkippedRow[]): string {
  const rows = skipped.map(({ line, reasons, values }) => [
    String(line),
    reasons.join(" / "),
    ...values,
  ]);
  const csv = Papa.unparse(
    [["行番号", "スキップ理由", ...headers], ...rows].map((cells) => cells.map(escapeFormula)),
  );
  return `﻿${csv}`;
}
