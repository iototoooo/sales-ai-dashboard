"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { monthLabel, rate, yen } from "@/lib/format";
import type { CategorySales } from "@/lib/kpi/aggregate";

const NAVY = "#1A2E5C";
const BLUE = "#3B82C4";
const GRID = "#E2E8F0";
const TICK = { fill: "#475569", fontSize: 12 };

const compactYen = (value: number) =>
  Math.abs(value) >= 10000
    ? `${(value / 10000).toLocaleString("ja-JP")}万円`
    : `${value.toLocaleString("ja-JP")}円`;

type TrendPoint = { month: string; revenue: number; grossProfit: number };

function trendLine(name: string, dataKey: keyof TrendPoint, color: string) {
  return (
    <Line
      name={name}
      dataKey={dataKey}
      stroke={color}
      strokeWidth={2}
      dot={{ r: 5, strokeWidth: 2, stroke: "#FFFFFF", fill: color }}
      activeDot={{ r: 6 }}
      isAnimationActive={false}
    />
  );
}

export function TrendChart({ data }: { data: TrendPoint[] }) {
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="month"
            tick={TICK}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            padding={{ left: 24, right: 24 }}
          />
          <YAxis
            tick={TICK}
            tickLine={false}
            axisLine={false}
            tickFormatter={compactYen}
            width={64}
          />
          <Tooltip
            formatter={(value) => yen(Number(value))}
            labelFormatter={(label) => monthLabel(String(label))}
          />
          <Legend formatter={(value) => <span className="text-slate-700">{value}</span>} />
          {trendLine("売上", "revenue", NAVY)}
          {trendLine("粗利", "grossProfit", BLUE)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CategoryChart({ data }: { data: CategorySales[] }) {
  return (
    <div style={{ height: data.length * 48 + 16 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 88, bottom: 0, left: 0 }}>
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis
            type="category"
            dataKey="category"
            tick={TICK}
            tickLine={false}
            axisLine={false}
            width={96}
          />
          <Tooltip
            cursor={{ fill: "#F1F5F9" }}
            formatter={(value, _name, item) => [
              `${yen(Number(value))}（構成比 ${rate((item.payload as CategorySales).share)}）`,
              "売上",
            ]}
          />
          <Bar
            dataKey="revenue"
            fill={NAVY}
            barSize={22}
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
          >
            <LabelList
              dataKey="revenue"
              position="right"
              fill="#334155"
              fontSize={12}
              formatter={(value) => yen(Number(value))}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
