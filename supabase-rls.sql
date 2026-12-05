create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  username text
);

alter table public.user_profiles
  add column if not exists username text;

create unique index if not exists user_profiles_username_ci_key
  on public.user_profiles (lower(username))
  where username is not null;

alter table public.user_fields
  alter column id set default gen_random_uuid(),
  alter column created_at set default now(),
  add column if not exists cameras jsonb not null default '[]'::jsonb;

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
declare
  profile_username text;
begin
  profile_username := nullif(lower(btrim(new.raw_user_meta_data ->> 'username')), '');
  if profile_username is not null
    and profile_username !~ '^[a-z0-9_.]{3,24}$' then
    raise exception 'Username must be 3-24 lowercase letters, digits, dots, or underscores.';
  end if;

  insert into public.user_profiles (id, email, username)
  values (new.id, new.email, profile_username)
  on conflict (id) do update
    set email = excluded.email,
        username = coalesce(excluded.username, user_profiles.username);
  return new;
end;
$$;

drop trigger if exists sync_user_profile_after_auth_change on auth.users;
create trigger sync_user_profile_after_auth_change
  after insert or update on auth.users
  for each row execute function public.sync_user_profile();

insert into public.user_profiles (id, email, username)
select
  id,
  email,
  nullif(lower(btrim(raw_user_meta_data ->> 'username')), '')
from auth.users
on conflict (id) do update
  set email = excluded.email,
      username = coalesce(excluded.username, user_profiles.username);

create or replace function public.resolve_login_email(identifier text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select profile.email
  from public.user_profiles as profile
  where profile.username = lower(btrim(identifier))
    and profile.email is not null
  limit 1
$$;

revoke all on function public.resolve_login_email(text) from public;
grant execute on function public.resolve_login_email(text) to anon, authenticated;

create or replace function public.update_field_cameras(p_field_id uuid, p_cameras jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved_cameras jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to update field cameras.';
  end if;

  if jsonb_typeof(p_cameras) is distinct from 'array'
    or jsonb_array_length(p_cameras) > 25 then
    raise exception 'Camera list must be a JSON array containing at most 25 entries.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_cameras) as item(camera)
    where jsonb_typeof(item.camera) is distinct from 'object'
      or coalesce(item.camera ->> 'id', '') !~ '^[A-Za-z0-9_-]{1,80}$'
      or length(coalesce(item.camera ->> 'name', '')) not between 1 and 100
      or coalesce(item.camera ->> 'type', '') not in ('hls', 'mjpeg')
      or length(coalesce(item.camera ->> 'url', '')) not between 1 and 2048
      or coalesce(item.camera ->> 'url', '') !~* '^https?://'
  ) then
    raise exception 'Camera list contains an invalid entry.';
  end if;

  update public.user_fields as field
  set cameras = p_cameras
  where field.id = p_field_id
    and (
      field.user_id = auth.uid()
      or exists (
        select 1
        from public.admin_users
        where admin_users.user_id = auth.uid()
      )
    )
  returning field.cameras into saved_cameras;

  if not found then
    raise exception 'Field not found or camera update is not authorized.';
  end if;

  return saved_cameras;
end;
$$;

revoke all on function public.update_field_cameras(uuid, jsonb) from public;
grant execute on function public.update_field_cameras(uuid, jsonb) to authenticated;
