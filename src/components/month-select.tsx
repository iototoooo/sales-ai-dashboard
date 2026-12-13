"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { monthLabel } from "@/lib/format";
import { ALL_PERIOD } from "@/lib/kpi/aggregate";

type Props = { month: string; months: string[]; uploadId?: string };

export function MonthSelect({ month, months, uploadId }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className="text-sm">
      表示月
      <select
        className="ml-2 rounded border border-slate-300 bg-white px-3 py-2"
        value={month}
        disabled={pending}
        onChange={(event) => {
          const query = new URLSearchParams({ month: event.target.value });
          if (uploadId) query.set("upload", uploadId);
          startTransition(() => router.push(`/?${query}`, { scroll: false }));
        }}
      >
        {[...months].reverse().map((item) => (
          <option key={item} value={item}>
            {monthLabel(item)}
          </option>
        ))}
        <option value={ALL_PERIOD}>{monthLabel(ALL_PERIOD)}</option>
      </select>
    </label>
  );
}
