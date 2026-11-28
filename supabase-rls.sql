create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text
);

alter table public.user_fields
  alter column id set default gen_random_uuid(),
  alter column created_at set default now();

alter table public.user_profiles enable row level security;
alter table public.admin_users enable row level security;
alter table public.user_fields enable row level security;

grant select on public.user_profiles, public.admin_users, public.user_fields to authenticated;
grant insert, delete on public.user_fields to authenticated;

-- Rebuild policies on these authorization tables so older permissive rules cannot
-- grant users the ability to create or remove their own assignments.
do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('user_profiles', 'admin_users', 'user_fields')
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      existing_policy.policyname,
      existing_policy.schemaname,
      existing_policy.tablename
    );
  end loop;
end;
$$;

create policy "Users can read their own admin status"
  on public.admin_users
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users and admins can read profiles"
  on public.user_profiles
  for select
  to authenticated
  using (
    (select auth.uid()) = id
    or exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

create policy "Users can read their assigned fields and admins can read all"
  on public.user_fields
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    or exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

create policy "Admins can assign fields"
  on public.user_fields
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

create policy "Admins can delete field assignments"
  on public.user_fields
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

create or replace function public.sync_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists sync_user_profile_after_auth_change on auth.users;
create trigger sync_user_profile_after_auth_change
  after insert or update on auth.users
  for each row execute function public.sync_user_profile();

insert into public.user_profiles (id, email)
select id, email
from auth.users
on conflict (id) do update
  set email = excluded.email;
