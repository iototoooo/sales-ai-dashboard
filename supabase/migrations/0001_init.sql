-- 売上分析ダッシュボード 初期スキーマ
-- 閲覧: ログイン済みの社内ユーザー全員 / 取り込み・分析の保存: 取り込んだ本人のみ
-- 前提: Supabase の Auth 設定で「新規登録」を必ず無効にすること（READMEを参照）

create table public.uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id),
  filename text not null check (char_length(filename) between 1 and 255),
  row_count integer not null check (row_count > 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  -- 正規化後の内容のハッシュ。同じ内容の二重取り込みを防ぐ。
  content_hash text not null unique check (content_hash ~ '^[0-9a-f]{64}$'),
  uploaded_at timestamptz not null default now()
);

create table public.sales_data (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references public.uploads (id) on delete cascade,
  row_no integer not null,
  order_date date not null,
  customer_id text not null check (customer_id <> ''),
  product_name text not null check (product_name <> ''),
  category text not null,
  sku text not null check (sku <> ''),
  quantity bigint not null check (quantity > 0),
  -- 円の整数のみ。端数を黙って丸めないよう、小数は制約で拒否する。
  revenue numeric not null check (revenue >= 0 and revenue = trunc(revenue)),
  cost numeric not null check (cost >= 0 and cost = trunc(cost)),
  unique (upload_id, row_no)
);

create index on public.sales_data (order_date);
create index on public.sales_data (category);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  upload_id uuid not null references public.uploads (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  -- 'mock' または利用したAIモデル名
  provider text not null,
  summary text not null,
  highlights jsonb not null,
  concerns jsonb not null,
  action_items jsonb not null,
  generated_at timestamptz not null default now(),
  -- 同じ月の分析は1回だけ生成して再利用する（API費用の抑制）
  unique (upload_id, month, provider)
);

alter table public.uploads enable row level security;
alter table public.sales_data enable row level security;
alter table public.reports enable row level security;

-- 未ログイン(anon)には何も許可しない。更新・削除は誰にも許可しない。
revoke all on public.uploads, public.sales_data, public.reports from anon, authenticated;
grant select, insert on public.uploads, public.sales_data, public.reports to authenticated;

create policy "members read uploads" on public.uploads
  for select to authenticated using (true);
create policy "members read sales" on public.sales_data
  for select to authenticated using (true);
create policy "members read reports" on public.reports
  for select to authenticated using (true);

create policy "insert own uploads" on public.uploads
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "insert sales into own uploads" on public.sales_data
  for insert to authenticated with check (
    exists (select 1 from public.uploads u where u.id = upload_id and u.user_id = (select auth.uid()))
  );
create policy "insert reports for own uploads" on public.reports
  for insert to authenticated with check (
    exists (select 1 from public.uploads u where u.id = upload_id and u.user_id = (select auth.uid()))
  );

-- アップロード記録と明細を1つのトランザクションで保存する（途中までの保存を防ぐ）。
-- security invoker なので、上のRLSがそのまま適用される。
create function public.import_sales(
  p_filename text,
  p_content_hash text,
  p_skipped_count integer,
  p_rows jsonb
) returns table (result_id uuid, created boolean)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.uploads (filename, row_count, skipped_count, content_hash)
  values (p_filename, jsonb_array_length(p_rows), p_skipped_count, p_content_hash)
  on conflict (content_hash) do nothing
  returning id into v_id;

  if v_id is null then
    return query select u.id, false from public.uploads u where u.content_hash = p_content_hash;
    return;
  end if;

  insert into public.sales_data
    (upload_id, row_no, order_date, customer_id, product_name, category, sku, quantity, revenue, cost)
  select v_id, r.ordinality, (r.value ->> 'order_date')::date, r.value ->> 'customer_id',
    r.value ->> 'product_name', r.value ->> 'category', r.value ->> 'sku',
    (r.value ->> 'quantity')::bigint, (r.value ->> 'revenue')::numeric, (r.value ->> 'cost')::numeric
  from jsonb_array_elements(p_rows) with ordinality as r (value, ordinality);

  return query select v_id, true;
end;
$$;

revoke all on function public.import_sales(text, text, integer, jsonb) from public, anon;
grant execute on function public.import_sales(text, text, integer, jsonb) to authenticated;
