create type public.mistlock_model as enum
  ('gpt-6-luna', 'gpt-5.4-mini', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra');

alter table public.campaigns
  add column dm_model public.mistlock_model not null default 'gpt-5.4-mini';
grant update (dm_model, title) on public.campaigns to authenticated;

-- Only a new assistant reply takes a snapshot. A retry cannot change it.
alter table public.messages add column dm_model public.mistlock_model;
update public.messages set dm_model = 'gpt-5.4-mini' where status = 'pending';

create table public.ai_usage (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  turn_id uuid not null,
  task text not null check (task in ('dm','title')),
  model public.mistlock_model not null,
  input_tokens integer check (input_tokens >= 0),
  cached_tokens integer check (cached_tokens >= 0),
  cache_write_tokens integer check (cache_write_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  estimated_usd numeric(16,9) check (estimated_usd >= 0),
  check (cached_tokens + cache_write_tokens <= input_tokens)
);
create index ai_usage_turn on public.ai_usage (campaign_id, turn_id);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from public, anon, authenticated;
grant select, insert on public.ai_usage to authenticated;
create policy own_usage on public.ai_usage for all to authenticated
  using (campaign_id in (select id from public.campaigns where owner_id = (select auth.uid())))
  with check (campaign_id in (select id from public.campaigns where owner_id = (select auth.uid())));

create or replace function public.mistlock_begin(
  game uuid, turn uuid, action text, claim uuid, previous uuid
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  last_reply public.messages%rowtype;
  selected_model public.mistlock_model;
begin
  select dm_model into selected_model from public.campaigns where id = game for update;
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
    insert into public.messages (campaign_id,turn_id,role,content,status,attempt,dm_model)
      values (game,turn,'assistant','','pending',claim,selected_model);
  end if;
  update public.campaigns set updated_at = now() where id = game;
  return 'ready';
end;
$$;
