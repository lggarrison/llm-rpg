-- Supabase Auth supplies the user. No privileged key is needed by Next.js.
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 96),
  updated_at timestamptz not null default now()
);
create index campaigns_library on public.campaigns (owner_id, updated_at desc);

create table public.messages (
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  turn_id uuid not null,
  position bigint generated always as identity,
  role text not null check (role in ('user','assistant')),
  content text not null check (length(content) <= 64000),
  status text not null default 'complete' check (status in ('pending','complete')),
  rolls jsonb not null default '[]' check (jsonb_typeof(rolls) = 'array'),
  attempt uuid,
  started_at timestamptz not null default now(),
  primary key (campaign_id, turn_id, role),
  check ((status = 'pending' and role = 'assistant' and attempt is not null)
      or (status = 'complete' and attempt is null and length(trim(content)) > 0))
);
create unique index messages_history on public.messages (campaign_id, position);
create unique index messages_one_pending on public.messages (campaign_id) where status = 'pending';

alter table public.campaigns enable row level security;
alter table public.messages enable row level security;
revoke all on public.campaigns, public.messages from public, anon, authenticated;
grant select, insert, update (updated_at) on public.campaigns to authenticated;
grant select, insert, update (attempt, started_at, status, content, rolls) on public.messages to authenticated;
create policy own_campaigns on public.campaigns for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy own_messages on public.messages for all to authenticated
  using (campaign_id in (select id from public.campaigns where owner_id = (select auth.uid())))
  with check (campaign_id in (select id from public.campaigns where owner_id = (select auth.uid())));

-- Claim a turn in one short transaction. Never hold a lock while calling the DM.
create function public.mistlock_begin(
  game uuid, turn uuid, action text, claim uuid, previous uuid
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  last_reply public.messages%rowtype;
begin
  perform 1 from public.campaigns where id = game for update;
  if not found then return 'missing'; end if;

  if exists (select 1 from public.messages where campaign_id = game and turn_id = turn
      and role = 'assistant' and status = 'complete') then
    return 'complete';
  end if;

  select * into last_reply from public.messages
    where campaign_id = game and role = 'assistant' order by position desc limit 1;
  if last_reply.status = 'pending' then
    if last_reply.turn_id <> turn then return 'stale'; end if;
    if last_reply.started_at > now() - interval '110 seconds' then return 'busy'; end if;
    update public.messages set attempt = claim, started_at = now()
      where campaign_id = game and turn_id = turn and role = 'assistant';
  else
    if last_reply.turn_id is distinct from previous then return 'stale'; end if;
    if length(trim(action)) not between 1 and 8000 then return 'invalid'; end if;
    insert into public.messages (campaign_id,turn_id,role,content)
      values (game,turn,'user',action);
    insert into public.messages (campaign_id,turn_id,role,content,status,attempt)
      values (game,turn,'assistant','','pending',claim);
  end if;
  update public.campaigns set updated_at = now() where id = game;
  return 'ready';
end;
$$;
revoke all on function public.mistlock_begin(uuid,uuid,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.mistlock_begin(uuid,uuid,text,uuid,uuid) to authenticated;
