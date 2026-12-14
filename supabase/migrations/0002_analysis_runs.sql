-- 有料のAI分析を送信する前に、実行権を1件ずつ記録する。
-- 二重クリック、複数タブ、複数サーバーからの同時実行による重複課金を防ぐ。

create table public.analysis_runs (
  id bigint generated always as identity primary key,
  upload_id uuid not null references public.uploads (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  provider text not null,
  started_at timestamptz not null default clock_timestamp()
);

alter table public.analysis_runs enable row level security;
-- 直接の読み書きは誰にも許可せず、下の関数だけが記録する。
revoke all on public.analysis_runs from anon, authenticated;

-- 上限値は src/lib/data/types.ts の ANALYSIS_LIMITS と対応させる。
-- security definer のため、本人確認を関数の中で行う。
create function public.claim_analysis(p_upload_id uuid, p_month text, p_provider text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.uploads u where u.id = p_upload_id and u.user_id = auth.uid()
  ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- 同時に呼ばれても1件ずつ判定する。
  perform pg_advisory_xact_lock(hashtext('public.claim_analysis'));

  if exists (
    select 1 from public.analysis_runs r
    where r.upload_id = p_upload_id and r.month = p_month and r.provider = p_provider
      and r.started_at > clock_timestamp() - interval '2 minutes'
  ) then
    return 'busy';
  end if;
  if (
    select count(*) from public.analysis_runs r
    where r.upload_id = p_upload_id and r.month = p_month and r.provider = p_provider
  ) >= 3 or (
    select count(*) from public.analysis_runs r
    where r.started_at > clock_timestamp() - interval '24 hours'
  ) >= 20 then
    return 'limit';
  end if;

  insert into public.analysis_runs (upload_id, month, provider)
  values (p_upload_id, p_month, p_provider);
  return 'claimed';
end;
$$;

revoke all on function public.claim_analysis(uuid, text, text) from public, anon;
grant execute on function public.claim_analysis(uuid, text, text) to authenticated;
