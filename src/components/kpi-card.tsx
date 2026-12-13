type Props = {
  label: string;
  value: string;
  /** 前月からの変化。比較できない場合は null。 */
  change: number | null;
  changeText: string;
  note?: string;
};

export function KpiCard({ label, value, change, changeText, note }: Props) {
  const [color, icon] =
    change === null || change === 0
      ? ["text-slate-600", ""]
      : change > 0
        ? ["text-green-700", "▲ "]
        : ["text-red-700", "▼ "];
  return (
    <div className="card border-l-4 border-l-brand-navy">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-3xl font-bold text-brand-navy">{value}</p>
      <p className={`mt-1 text-sm font-semibold ${color}`}>
        {change === null ? "前月比 —（比較できる前月データなし）" : `${icon}前月比 ${changeText}`}
      </p>
      {note && <p className="mt-2 text-xs text-slate-600">{note}</p>}
    </div>
  );
}
