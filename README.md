# 売上分析ダッシュボード

売上CSVを取り込み、KPI・グラフ・分析コメントを表示する社内向けダッシュボードです。
学習課題として作成しており、AI分析は現在**モック（定型文）**です。Claude APIには接続していません。

## 機能

- CSVのドラッグ＆ドロップ取り込み（列名・日付・金額の正規化、スキップ行の理由表示とCSV出力、重複防止）
- 売上・粗利・リピート率と前月比、月次推移、カテゴリ別売上、SKUトップ10（月別・全期間）
- 分析コメント（サマリー・注目ポイント・懸念点・アクション提案）。集計にない数値を含む応答は破棄
- ログイン（Supabase Auth）と行単位のアクセス制御（RLS）

Next.js / TypeScript / Tailwind CSS / Recharts / Supabase

## ローカルでの起動

Node.js 22以上が必要です。

```bash
npm ci
cp .env.example .env.local
npm run dev        # http://localhost:3800
```

動作確認には `tests/fixtures/synthetic-sales.csv`（自作の架空データ）を使えます。

| コマンド | 内容 |
| --- | --- |
| `npm run type-check` | 型チェック |
| `npm run lint` | Lint |
| `npm test` | 自動テスト（DBのルールも組み込みのPostgreSQLで検証。外部接続なし） |
| `npm run build` | 本番ビルド |

## 環境変数

| 名前 | 内容 |
| --- | --- |
| `APP_MODE` | `local` でログインなしのローカル確認用になる。Vercel上では無効 |
| `SUPABASE_URL` | SupabaseプロジェクトのURL |
| `SUPABASE_PUBLISHABLE_KEY` | Supabaseの公開キー。サービスロールキーは使わない |
| `ANTHROPIC_API_KEY` | AI分析の評価でだけ使う。アプリ本体とCIでは使わない |

Supabaseの設定も `APP_MODE` もない場合は、データを公開せず503を返します。

## 運用マニュアル

1. 売上CSVを用意する。**前月比と推移を見たい期間をすべて1つのCSVに含める**
2. ログインし、CSVをドラッグ＆ドロップする
3. 「○行成功 / ×行スキップ」を確認する。スキップがあればCSVをダウンロードして直し、全体を取り込み直す
4. 「分析を生成」を押す
5. 画面のスクリーンショットを社内報告に使う

表示されるのは最後に取り込んだCSVだけです。複数のCSVは合算しません。

| 困ったとき | 対処 |
| --- | --- |
| 全行がスキップされた | 表示された理由を確認し、日付や金額の形式を直す |
| 必須の列が見つからない | 下の列名に合わせる |
| 文字コードのエラー | Excelの「CSV UTF-8（コンマ区切り）」で保存し直す |
| 分析に失敗する | もう一度「分析を生成」を押す |

## CSVの仕様

UTF-8、カンマ区切り、1行目は見出し、3MBまで。

| 列 | 必須 | 内容 | 認識する別名の例 |
| --- | --- | --- | --- |
| `order_date` | ○ | `YYYY-MM-DD` または `YYYY/MM/DD`（日本時間の時刻付きも可） | Order Date, Created at, 注文日 |
| `customer_id` | ○ | 顧客ID | 顧客ID |
| `product_name` | ○ | 商品名 | Lineitem name, 商品名 |
| `category` | | 空欄は「未分類」 | Product Type, カテゴリ |
| `sku` | ○ | 商品コード | Lineitem sku, 品番 |
| `quantity` | ○ | 1以上の整数 | Lineitem quantity, 数量 |
| `revenue` | ○ | その行の売上合計（円） | 売上 |
| `cost` | ○ | その行の原価合計（円） | 原価 |

- 金額の `¥`、`円`、桁区切りのカンマ、全角数字は正規化します。
- 空欄、マイナス、円未満の端数は0や近い値に置き換えず、理由を付けてスキップします。返品は未対応です。
- 単価の列（Lineitem price など）は売上として扱いません。
- Shopify標準の注文CSVには原価と行ごとの売上合計がないため、上の形式に整える必要があります。

KPIの計算方法は [docs/kpi-definition.md](docs/kpi-definition.md) を参照してください。

## Supabaseの設定（未実施）

**実際のSupabase環境ではまだ検証していません。** アクセス制御（RLS）は、組み込みのPostgreSQLに
Supabaseのロールを再現して検証しています。ログインと保存は、接続後に実環境での確認が必要です。

1. `supabase/migrations/0001_init.sql` を実行する
2. **Authenticationの設定で新規登録（Allow new users to sign up）を無効にする。**
   ログインした人は全員データを閲覧できるため、有効のままだと第三者が登録して閲覧できてしまう
3. 利用者を管理画面から追加する

## AI分析の評価（有料API）

2025年11月の教材データで、Claudeの分析品質を評価します。教材CSVがある環境でだけ動きます。

```bash
npm run eval:analysis                  # 確認のみ。費用の上限を表示し、APIは呼ばない
npm run eval:analysis -- --execute     # 1回だけ実行する（有料）
```

- モデルは `claude-haiku-5-5`（標準）と `claude-sonnet-5-5` を `--model` で選べます。
- 累計0.10 USDを超える可能性があれば送信しません。予算は `.eval/` の記録から計算するため、途中で消さないでください。
- 同じ内容は再実行せず、保存済みの結果を表示します。やり直す場合だけ `--rerun` を付けます。
- 送信するのは集計値だけです。顧客IDは含みません。
- 結果は `.eval/`（Git管理外）に保存します。`.md` の確認欄で文章の内容を人が判断します。
- 依存先の取り違えなど、文章の矛盾も簡易検査します。見落としがあるため、合格でも人の確認は省略できません。

## CI/CD

PRとmainへのpushで、型チェック・Lint・テスト・ビルドを実行します（`.github/workflows/ci.yml`）。
どれかが失敗すると後続は止まります。APIキーは使わず、有料APIも呼びません。
Vercelへの自動デプロイは未接続です。
