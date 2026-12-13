"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { uploadCsv, type UploadResult } from "@/app/actions";
import { buildSkippedCsv } from "@/lib/csv/skipped-csv";
import type { SkippedRow } from "@/lib/csv/types";

const MAX_BYTES = 3 * 1024 * 1024;
const PREVIEW_ROWS = 10;

export function UploadPanel() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(files: FileList | null) {
    const file = files?.[0];
    if (!file || pending) return;
    if (files.length > 1) {
      setResult({ status: "error", message: "CSVは1ファイルずつ取り込んでください。" });
      return;
    }
    if (file.size > MAX_BYTES) {
      setResult({ status: "error", message: "ファイルサイズが上限（3MB）を超えています。" });
      return;
    }
    const formData = new FormData();
    formData.set("file", file);
    setResult(null);
    startTransition(async () => {
      try {
        const response = await uploadCsv(formData);
        setResult(response);
        if (response.status === "created") router.push("/");
      } catch {
        setResult({ status: "error", message: "通信に失敗しました。再度お試しください。" });
      }
    });
  }

  return (
    <section aria-label="CSVアップロード" className="space-y-3">
      <div
        data-testid="dropzone"
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          submit(event.dataTransfer.files);
        }}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-dashed p-5 ${
          dragging ? "border-brand-navy bg-blue-50" : "border-slate-300 bg-white"
        }`}
      >
        <div>
          <p className="font-semibold">売上CSVをここにドラッグ＆ドロップ</p>
          <p className="text-sm text-slate-600">
            UTF-8・3MBまで。前月比の表示には前月分のデータも必要です。
          </p>
        </div>
        <button className="button" disabled={pending} onClick={() => input.current?.click()}>
          {pending ? "処理中…" : "ファイルを選択"}
        </button>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          aria-label="売上CSVファイル"
          className="hidden"
          onChange={(event) => {
            submit(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
      <div aria-live="polite">
        {pending && <p className="card text-sm">CSVを確認しています…</p>}
        {!pending && result && <ResultMessage result={result} />}
      </div>
    </section>
  );
}

function ResultMessage({ result }: { result: UploadResult }) {
  const skipped = result.skipped ?? [];
  return (
    <div className="card space-y-3 text-sm">
      {result.status === "error" && (
        <p className="font-semibold text-red-700">取り込めませんでした: {result.message}</p>
      )}
      {result.status === "created" && (
        <p className="font-semibold">
          処理完了: {result.validCount}行成功 / {skipped.length}行スキップ
        </p>
      )}
      {result.status === "duplicate" && (
        <p className="font-semibold">
          同じ内容のCSVが取り込み済みのため、保存しませんでした。{" "}
          <Link className="text-brand-navy underline" href={`/?upload=${result.uploadId}`}>
            取り込み済みのデータを表示
          </Link>
        </p>
      )}
      {result.status !== "error" && result.duplicateRowCount > 0 && (
        <p className="text-amber-800">
          ⚠ 内容が完全に同じ行が{result.duplicateRowCount}
          行あります。集計に含めています。誤って重複していないか確認してください。
        </p>
      )}
      {skipped.length > 0 && <SkippedRows headers={result.headers ?? []} skipped={skipped} />}
    </div>
  );
}

function SkippedRows({ headers, skipped }: { headers: string[]; skipped: SkippedRow[] }) {
  function download() {
    const blob = new Blob([buildSkippedCsv(headers, skipped)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "skipped-rows.csv";
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <>
      <ul className="list-disc space-y-1 pl-5">
        {skipped.slice(0, PREVIEW_ROWS).map((row) => (
          <li key={row.line} className="break-all">
            {row.line}行目: {row.reasons.join(" / ")}
          </li>
        ))}
      </ul>
      {skipped.length > PREVIEW_ROWS && <p>ほか{skipped.length - PREVIEW_ROWS}行</p>}
      <button className="button" onClick={download}>
        スキップ行をCSVでダウンロード
      </button>
    </>
  );
}
