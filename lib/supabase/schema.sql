
create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);

create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_members
    where room_id = p_room_id and user_id = auth.uid()
  );
$$;

create or replace function public.join_room_by_code(p_code text)
returns setof public.rooms
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.rooms;
begin
  if auth.uid() is null then
    raise exception 'Нужно войти в аккаунт';
  end if;

  select * into target from public.rooms
  where code = upper(trim(p_code));

  if not found then
    raise exception 'Комната не найдена';
  end if;

  insert into public.room_members(room_id, user_id)
  values (target.id, auth.uid())
  on conflict do nothing;

  return next target;
end;
$$;

revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;
revoke all on function public.join_room_by_code(text) from public;
grant execute on function public.join_room_by_code(text) to authenticated;

alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.messages enable row level security;

create policy "read rooms" on public.rooms
for select to authenticated
using (owner_id = auth.uid() or public.is_room_member(id));

create policy "create rooms" on public.rooms
for insert to authenticated
with check (owner_id = auth.uid());

create policy "read members" on public.room_members
for select to authenticated
using (public.is_room_member(room_id));

create policy "join self" on public.room_members
for insert to authenticated
with check (user_id = auth.uid());

create policy "read messages" on public.messages
for select to authenticated
using (public.is_room_member(room_id));

create policy "send messages" on public.messages
for insert to authenticated
with check (
  user_id = auth.uid()
  and public.is_room_member(room_id)
);
