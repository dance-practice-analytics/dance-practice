-- Hard usage limits for the AI Edge Functions (FR-3.7.9, NFR security). Until now
-- generate-feedback counted the caller's `feedback` rows (which the owner may delete,
-- and failed model calls left no row), and mika-chat counted in the memory of one
-- function instance. Both now count the rows of this table, which the owner can insert
-- but not change, back-date or delete while they still count.
--
-- Each row is one request that reached the model: who (owner_id), which function and
-- when. No question, metric, note or attempt id.

create table if not exists public.ai_requests (
  id          bigint generated always as identity primary key,
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  fn          text not null check (fn in ('generate-feedback', 'mika-chat')),
  created_at  timestamptz not null default now()
);

create index if not exists ai_requests_owner_fn_time on public.ai_requests (owner_id, fn, created_at desc);

alter table public.ai_requests enable row level security;

drop policy if exists "own rows - select" on public.ai_requests;
drop policy if exists "own rows - insert" on public.ai_requests;
drop policy if exists "own old rows - delete" on public.ai_requests;
create policy "own rows - select" on public.ai_requests for select to authenticated
  using (owner_id = (select auth.uid()));
create policy "own rows - insert" on public.ai_requests for insert to authenticated
  with check (owner_id = (select auth.uid()));
-- Rows older than the one-hour window no longer count, so "Delete all my data" may remove them.
create policy "own old rows - delete" on public.ai_requests for delete to authenticated
  using (owner_id = (select auth.uid()) and created_at < now() - interval '1 hour');

revoke all on public.ai_requests from anon, authenticated;
grant select, delete on public.ai_requests to authenticated;
-- Only the function name is written by the caller: created_at and owner_id keep their defaults.
grant insert (fn) on public.ai_requests to authenticated;

comment on table public.ai_requests is
  'One row per AI request that reached the model (function and time only), for the hourly limits. Insert-only for the owner; rows older than an hour may be deleted.';
