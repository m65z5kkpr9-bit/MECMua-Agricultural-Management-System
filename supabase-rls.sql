alter table public.user_fields
  alter column id set default gen_random_uuid();

alter table public.user_fields
  alter column created_at set default now();

alter table public.user_fields enable row level security;

drop policy if exists "Users can read their own fields" on public.user_fields;
create policy "Users can read their own fields"
  on public.user_fields
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can save their own fields" on public.user_fields;
create policy "Users can save their own fields"
  on public.user_fields
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);
