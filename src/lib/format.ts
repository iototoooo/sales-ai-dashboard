export const yen = (value: number) =>
  value < 0 ? `-¥${(-value).toLocaleString("ja-JP")}` : `¥${value.toLocaleString("ja-JP")}`;

export const rate = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)}%`);

export const signed = (value: number | null, unit: "%" | "pt") =>
  value === null ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(1)}${unit}`;

export const monthLabel = (month: string) => {
  const [year, value] = month.split("-");
  return `${year}年${Number(value)}月`;
};
