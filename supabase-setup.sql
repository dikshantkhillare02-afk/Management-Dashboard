-- Gym dashboard: online backup tables for Supabase.
-- Run this ONCE: Supabase dashboard > SQL Editor > New query > paste > Run.

create table if not exists public.gym_backups (
  user_id    uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  mobile     text not null check (mobile ~ '^[0-9]{10}$'),
  rev        integer not null default 1,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  constraint gym_backups_size check (pg_column_size(data) < 5000000)
);

alter table public.gym_backups enable row level security;

-- Each signed-in customer can only see and change their own row.
drop policy if exists "own row select" on public.gym_backups;
drop policy if exists "own row insert" on public.gym_backups;
drop policy if exists "own row update" on public.gym_backups;

create policy "own row select" on public.gym_backups
  for select to authenticated using (user_id = auth.uid());
create policy "own row insert" on public.gym_backups
  for insert to authenticated with check (user_id = auth.uid());
create policy "own row update" on public.gym_backups
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- No delete policy on purpose: customers can not delete their backup from the app.
-- Visitors who are not signed in (the anon role) get no access at all.
revoke all on public.gym_backups from anon;
grant select, insert, update on public.gym_backups to authenticated;
