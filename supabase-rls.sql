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

create table if not exists public.field_logs (
  id uuid primary key default gen_random_uuid(),
  field_id uuid not null references public.user_fields(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_type text not null,
  log_date date not null,
  amount numeric(12,3),
  unit text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.field_logs
  add column if not exists updated_at timestamptz not null default now();

alter table public.field_logs
  alter column user_id set default auth.uid();

do $$
declare
  constraint_name text;
begin
  foreach constraint_name in array array[
    'field_logs_operation_type_check',
    'field_logs_amount_check',
    'field_logs_unit_limit',
    'field_logs_note_limit'
  ]
  loop
    execute format(
      'alter table public.field_logs drop constraint if exists %I',
      constraint_name
    );
  end loop;
end;
$$;

alter table public.field_logs
  add constraint field_logs_operation_type_check
  check (operation_type in ('irrigation', 'pesticide', 'fertilizer', 'harvest', 'other'));

alter table public.field_logs
  add constraint field_logs_amount_check
  check (amount is null or amount >= 0);

alter table public.field_logs
  add constraint field_logs_unit_limit
  check (unit is null or length(unit) <= 40);

alter table public.field_logs
  add constraint field_logs_note_limit
  check (note is null or length(note) <= 1000);

alter table public.field_logs enable row level security;

grant select, insert, update, delete on public.field_logs to authenticated;

create index if not exists field_logs_field_date_idx
  on public.field_logs(field_id, log_date desc);

do $$
declare
  publication_covers_all_tables boolean;
begin
  select puballtables
  into publication_covers_all_tables
  from pg_publication
  where pubname = 'supabase_realtime';

  if not found then
    raise exception 'Supabase Realtime publication is unavailable.';
  end if;

  if publication_covers_all_tables then
    return;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_fields'
  ) then
    execute 'alter publication supabase_realtime add table public.user_fields';
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'field_logs'
  ) then
    execute 'alter publication supabase_realtime add table public.field_logs';
  end if;
end;
$$;

drop policy if exists "MECMua users receive their private Duo Sync events" on realtime.messages;
create policy "MECMua users receive their private Duo Sync events"
  on realtime.messages
  for select
  to authenticated
  using (realtime.topic() = 'mecmua-duo:' || (select auth.uid()::text));

drop policy if exists "MECMua users send their private Duo Sync events" on realtime.messages;
create policy "MECMua users send their private Duo Sync events"
  on realtime.messages
  for insert
  to authenticated
  with check (realtime.topic() = 'mecmua-duo:' || (select auth.uid()::text));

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
      and tablename in ('user_profiles', 'admin_users', 'user_fields', 'field_logs')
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

create policy "Users read logs for their assigned fields and admins read all logs"
  on public.field_logs
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.user_fields
      where user_fields.id = field_logs.field_id
        and (
          user_fields.user_id = (select auth.uid())
          or exists (
            select 1
            from public.admin_users
            where admin_users.user_id = (select auth.uid())
          )
        )
    )
  );

create policy "Users add logs to their assigned fields"
  on public.field_logs
  for insert
  to authenticated
  with check (
    field_logs.user_id = (select auth.uid())
    and exists (
      select 1
      from public.user_fields
      where user_fields.id = field_logs.field_id
        and user_fields.user_id = (select auth.uid())
    )
  );

create policy "Users manage their own field logs"
  on public.field_logs
  for update
  to authenticated
  using (
    field_logs.user_id = (select auth.uid())
    and exists (
      select 1
      from public.user_fields
      where user_fields.id = field_logs.field_id
        and user_fields.user_id = (select auth.uid())
    )
  )
  with check (
    field_logs.user_id = (select auth.uid())
    and exists (
      select 1
      from public.user_fields
      where user_fields.id = field_logs.field_id
        and user_fields.user_id = (select auth.uid())
    )
  );

create policy "Users delete their own field logs"
  on public.field_logs
  for delete
  to authenticated
  using (
    field_logs.user_id = (select auth.uid())
    and exists (
      select 1
      from public.user_fields
      where user_fields.id = field_logs.field_id
        and user_fields.user_id = (select auth.uid())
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

create table if not exists public.ai_chat_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  user_email text not null,
  prompt text not null,
  response text not null,
  created_at timestamptz not null default now(),
  constraint ai_chat_logs_prompt_limit check (length(prompt) between 1 and 20000),
  constraint ai_chat_logs_response_limit check (length(response) between 1 and 100000)
);

alter table public.ai_chat_logs enable row level security;
grant select, insert on public.ai_chat_logs to authenticated;

create index if not exists ai_chat_logs_created_at_idx
  on public.ai_chat_logs(created_at desc);
create index if not exists ai_chat_logs_user_created_at_idx
  on public.ai_chat_logs(user_id, created_at desc);

drop policy if exists "Users create their own AI chat logs" on public.ai_chat_logs;
create policy "Users create their own AI chat logs"
  on public.ai_chat_logs
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and user_email = (select auth.jwt() ->> 'email')
  );

drop policy if exists "Users and admins read AI chat logs" on public.ai_chat_logs;
create policy "Users and admins read AI chat logs"
  on public.ai_chat_logs
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

create table if not exists public.admin_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  sender_role text not null check (sender_role in ('user', 'admin')),
  message text not null check (length(message) between 1 and 4000),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.admin_messages
  add column if not exists metadata jsonb;

alter table public.admin_messages enable row level security;
grant select, insert, update on public.admin_messages to authenticated;

create index if not exists admin_messages_user_created_at_idx
  on public.admin_messages(user_id, created_at);
create index if not exists admin_messages_unread_idx
  on public.admin_messages(is_read, created_at desc);

drop policy if exists "Users and admins read admin messages" on public.admin_messages;
create policy "Users and admins read admin messages"
  on public.admin_messages
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

drop policy if exists "Users send their own messages" on public.admin_messages;
create policy "Users send their own messages"
  on public.admin_messages
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and sender_role = 'user'
    and is_read = false
  );

drop policy if exists "Admins reply to users" on public.admin_messages;
create policy "Admins reply to users"
  on public.admin_messages
  for insert
  to authenticated
  with check (
    sender_role = 'admin'
    and exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );

drop policy if exists "Admins mark messages as read" on public.admin_messages;
create policy "Admins mark messages as read"
  on public.admin_messages
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users
      where admin_users.user_id = (select auth.uid())
    )
  );
