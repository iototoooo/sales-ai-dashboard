import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "売上分析ダッシュボード",
  description: "売上CSVからKPI・グラフ・分析コメントを作成します",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
