create type public.mistlock_ruleset as enum ('d20', 'story', 'player', 'suggest', 'dm');

create table public.player_preferences (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  default_ruleset public.mistlock_ruleset not null default 'd20'
);
alter table public.player_preferences enable row level security;
revoke all on public.player_preferences from public, anon, authenticated;
grant select, insert, update (default_ruleset) on public.player_preferences to authenticated;
create policy own_preferences on public.player_preferences for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

alter table public.campaigns
  add column ruleset public.mistlock_ruleset not null default 'd20',
  add column house_rules text not null default '' check (length(house_rules) <= 4000),
  add column custom_rules text not null default '' check (length(custom_rules) <= 4000),
  add column rules_revision integer not null default 0,
  add column recover_rules boolean not null default true;
alter table public.campaigns alter column recover_rules set default false;
grant update (ruleset, house_rules, custom_rules, recover_rules) on public.campaigns to authenticated;

-- Null mode identifies pre-upgrade history, including any in-flight reply.
alter table public.messages
  add column ruleset public.mistlock_ruleset,
  add column rules_revision integer,
  add column active_rules text,
  add column recover_rules boolean not null default false,
  add column rule_draft text check (length(rule_draft) <= 4000),
  add column proposed_ruleset public.mistlock_ruleset,
  add column decision text check (decision in ('switch', 'keep')),
  add constraint story_only check (ruleset <> 'story' or (rolls = '[]' and rule_draft is null));
grant update (rule_draft, proposed_ruleset) on public.messages to authenticated;

-- An UPDATE takes the same row lock as a turn claim. Even an expired
-- attempt must finish with its original settings before the player can edit.
create function public.mistlock_guard_rules() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.messages where campaign_id = old.id and status = 'pending') then
    raise exception 'Finish this turn first' using errcode = 'PT409';
  end if;
  if (new.ruleset, new.house_rules, new.custom_rules)
      is distinct from (old.ruleset, old.house_rules, old.custom_rules) then
    new.rules_revision := old.rules_revision + 1;
  end if;
  return new;
end;
$$;
revoke all on function public.mistlock_guard_rules() from public, anon, authenticated;
create trigger protect_rules before update of ruleset, house_rules, custom_rules on public.campaigns
  for each row execute function public.mistlock_guard_rules();

-- The guarded completion and publication of staged edits are one transaction.
create function public.mistlock_publish_rules() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.rule_draft is not null or (new.recover_rules and new.proposed_ruleset is null) then
    update public.campaigns set
      house_rules = case when ruleset = 'd20' then coalesce(new.rule_draft, house_rules) else house_rules end,
      custom_rules = case when ruleset in ('player','suggest','dm') then coalesce(new.rule_draft, custom_rules) else custom_rules end,
      recover_rules = recover_rules and not new.recover_rules
    where id = new.campaign_id and rules_revision = new.rules_revision and ruleset = new.ruleset;
    if not found then raise exception 'Rules changed' using errcode = 'PT409'; end if;
  end if;
  return new;
end;
$$;
revoke all on function public.mistlock_publish_rules() from public, anon, authenticated;
create trigger publish_rules after update of status on public.messages
  for each row when (old.status = 'pending' and new.status = 'complete')
  execute function public.mistlock_publish_rules();

drop function public.mistlock_begin(uuid,uuid,text,uuid,uuid);
create function public.mistlock_begin(
  game uuid, turn uuid, action text, claim uuid, previous uuid,
  expected_revision integer default null, choice text default null
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  last_reply public.messages%rowtype;
  current_game public.campaigns%rowtype;
begin
  select * into current_game from public.campaigns where id = game for update;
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
      where campaign_id = game and turn_id = turn and role = 'assistant' and status = 'pending';
    if not found then return 'complete'; end if;
  else
    if last_reply.turn_id is distinct from previous
        or coalesce(expected_revision, 0) <> current_game.rules_revision then return 'stale'; end if;
    if length(trim(action)) not between 1 and 8000 then return 'invalid'; end if;
    -- During a rolling deploy the old route still calls the five-argument
    -- signature. Finish those turns with the old prompt even after a restart.
    if expected_revision is null then
      if choice is not null then return 'stale'; end if;
      update public.campaigns set recover_rules = true where id = game;
      current_game.ruleset := null;
      current_game.recover_rules := false;
    end if;
    if choice is not null then
      if choice not in ('switch','keep') or last_reply.proposed_ruleset is null
          or last_reply.rules_revision is distinct from expected_revision then return 'stale'; end if;
      if choice = 'switch' then
        update public.campaigns set ruleset = last_reply.proposed_ruleset
          where id = game returning * into current_game;
      end if;
    end if;
    insert into public.messages (campaign_id,turn_id,role,content,ruleset,decision)
      values (game,turn,'user',action,current_game.ruleset,choice);
    insert into public.messages (campaign_id,turn_id,role,content,status,attempt,dm_model,
      ruleset,rules_revision,active_rules,recover_rules,decision)
      values (game,turn,'assistant','','pending',claim,current_game.dm_model,
        current_game.ruleset,current_game.rules_revision,
        case current_game.ruleset when 'story' then '' when 'd20' then current_game.house_rules
          else current_game.custom_rules end,
        current_game.recover_rules and current_game.ruleset = 'd20',choice);
  end if;
  update public.campaigns set updated_at = now() where id = game;
  return 'ready';
end;
$$;
revoke all on function public.mistlock_begin(uuid,uuid,text,uuid,uuid,integer,text) from public, anon, authenticated;
grant execute on function public.mistlock_begin(uuid,uuid,text,uuid,uuid,integer,text) to authenticated;
