-- The player session proves ownership. The second credential authorizes
-- the Next.js journal service to read facts the player has not learned.
create schema mistlock;
revoke all on schema mistlock from public, anon, authenticated;
create table mistlock.server_key (key text primary key);
insert into mistlock.server_key values (gen_random_uuid()::text || gen_random_uuid()::text);

alter table public.ai_usage drop constraint ai_usage_task_check,
  add constraint ai_usage_task_check check (task in ('dm','title','journal','reconstruction'));

create table mistlock.books (
  game uuid primary key references public.campaigns on delete cascade,
  revision bigint not null default 0,
  edition text not null default '5.2.1',
  clock bigint not null default 0 check (clock >= 0),
  scene text,
  combat_round integer not null default 0 check (combat_round between 0 and 1000),
  checkpoint bigint not null default 0,
  boundary bigint not null default 0,
  choice text not null default 'live' check (choice in ('live','offer','scan','review')),
  scanned bigint not null default 0,
  draft jsonb,
  token uuid,
  expires timestamptz,
  target bigint,
  scanning boolean
);

-- A completed reply and its ending are published in the same guarded write.
alter table public.messages
  add column inherited boolean not null default false,
  add column ending boolean not null default false,
  add column successor boolean not null default false,
  add constraint valid_ending check (
    not (ending and successor) and
    (not (ending or successor) or (role='assistant' and status='complete')));
grant update (ending) on public.messages to authenticated;
create unique index campaign_ending on public.messages(campaign_id) where ending;

-- Inherited history has no bill in the receiving campaign.
-- Keep the summary and recent log consistent without transferring the whole history.
create or replace function public.mistlock_cost(game uuid)
returns table (estimated_usd numeric, incomplete boolean, request_count bigint, recent jsonb)
language sql stable security invoker set search_path = '' as $$
  with calls as (
    select id, turn_id, created_at, task, model, input_tokens, cached_tokens,
           cache_write_tokens, output_tokens, estimated_usd
    from public.ai_usage where campaign_id = game
  )
  select sum(u.estimated_usd),
    count(u.id) <> count(u.estimated_usd) or exists (
      -- Includes campaigns that started before usage collection.
      select 1 from public.messages m
      where m.campaign_id = game and not m.inherited and m.role = 'assistant' and m.status = 'complete'
        and not exists (select 1 from calls d where d.turn_id = m.turn_id and d.task = 'dm')
    ),
    count(u.id),
    coalesce((select jsonb_agg(r order by r.id desc)
      from (select * from calls order by id desc limit 5) r), '[]'::jsonb)
  from public.campaigns c left join calls u on true
  where c.id = game
  group by c.id;
$$;

create function mistlock.guard_ending() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists(select from public.messages m where m.campaign_id=new.campaign_id and m.ending)
  then raise exception 'This adventure has ended' using errcode='PT409'; end if;
  return new;
end $$;
create trigger guard_ending before insert on public.messages
  for each row execute function mistlock.guard_ending();

-- One rolling snapshot per campaign. It stays private, including DM notes.
create table mistlock.safe_points (
  game uuid primary key references mistlock.books on delete cascade,
  through_position bigint not null,
  world jsonb not null,
  ruleset public.mistlock_ruleset not null,
  house_rules text not null, custom_rules text not null
);

-- Move the old hero and their holdings together and free the hero ID.
-- This also runs when the copied journal reaches the ending during catch-up.
create function mistlock.retire_hero(g uuid) returns void
language plpgsql set search_path = '' as $$
declare
  fallen text := 'fallen-' || gen_random_uuid()::text;
  former text;
begin
  update mistlock.books set scene=null, combat_round=0 where game=g;
  update mistlock.visits v set departure=b.clock from mistlock.books b
    where b.game=g and v.game=g and v.departure is null;
  delete from mistlock.safe_points where game=g;
  select id into former from mistlock.characters where game=g and kind='hero';
  if former is null then return; end if;
  insert into mistlock.entries(game,kind,id,facts)
    select g,'person',fallen,facts || jsonb_build_object('kind','person','id',fallen)
    from mistlock.characters where game=g and kind='hero';
  update mistlock.inventory set holder=fallen,holder_kind='person' where game=g and holder=former;
  update mistlock.items set facts=jsonb_set(facts,'{depleted}',((facts->'depleted')-former) || to_jsonb(fallen))
    where game=g and facts->'depleted' ? former;
  delete from mistlock.characters where game=g and kind='hero';
end $$;

-- Old completed replies are outside the normal queue, even after a decline.
-- The ordered completed messages themselves are the durable work queue.
insert into mistlock.books(game, checkpoint, boundary, choice)
select c.id, coalesce(max(m.position),0), coalesce(max(m.position),0),
  case when max(m.position) is null then 'live' else 'offer' end
from public.campaigns c left join public.messages m
  on m.campaign_id=c.id and m.role='assistant' and m.status='complete' group by c.id;

create function mistlock.start_book() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into mistlock.books(game) values (new.id);
  return new;
end $$;
create trigger start_book after insert on public.campaigns
  for each row execute function mistlock.start_book();

create table mistlock.entries (
  game uuid references mistlock.books on delete cascade,
  kind text not null, id text not null, facts jsonb not null,
  primary key(game,kind,id)
) partition by list(kind);
create table mistlock.characters partition of mistlock.entries for values in ('hero','person','monster');
create table mistlock.items partition of mistlock.entries for values in ('item');
create table mistlock.places partition of mistlock.entries for values in ('place');
create table mistlock.rules partition of mistlock.entries for values in ('rule');
create unique index single_hero on mistlock.characters(game) where kind='hero';
create table mistlock.inventory (
  game uuid not null, item text not null, holder text not null,
  item_kind text generated always as ('item'::text) stored,
  holder_kind text not null check (holder_kind in ('hero','person','monster','place')),
  quantity integer check(quantity > 0),
  primary key(game,item,holder),
  foreign key(game,item_kind,item) references mistlock.entries on delete cascade,
  foreign key(game,holder_kind,holder) references mistlock.entries on delete cascade
);
create index contents on mistlock.inventory(game,holder);
create table mistlock.visits (
  game uuid references mistlock.books on delete cascade, source uuid, place text not null,
  arrival bigint not null, departure bigint, observation text not null,
  primary key(game,source), check(departure >= arrival)
);
create index revisit on mistlock.visits(game,place,arrival desc);
create table mistlock.templates (
  owner_id uuid references auth.users on delete cascade,
  family text not null, identity_key text not null, template jsonb not null,
  primary key(owner_id,family,identity_key)
);
create table mistlock.references_used (
  edition text, topic text, entry jsonb not null, verified_at timestamptz not null,
  primary key(edition,topic)
);
create table mistlock.turn_memory (
  game uuid references mistlock.books on delete cascade, turn uuid,
  context jsonb, sources jsonb not null default '[]',
  primary key(game,turn)
);

-- Keep graph links relational. Only changed records need new row versions.
create function mistlock.save_world(g uuid, w jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if jsonb_typeof(w->'entries') is distinct from 'array' or
    jsonb_array_length(w->'entries') <> (select count(distinct e->>'id') from jsonb_array_elements(w->'entries') e)
  then raise exception 'Invalid journal'; end if;
  update mistlock.books set clock=(w->>'clock')::bigint,scene=w->>'scene',
    combat_round=coalesce((w->>'combatRound')::integer,0) where game=g;
  insert into mistlock.entries as old (game,kind,id,facts)
    select g,e->>'kind',e->>'id',e-'holdings' from jsonb_array_elements(w->'entries') e
    on conflict(game,kind,id) do update set facts=excluded.facts where old.facts<>excluded.facts;
  delete from mistlock.inventory where game=g;
  if exists (
    select 1 from jsonb_array_elements(w->'entries') e
    where e->>'unique'='true' and (select coalesce(sum(coalesce(value::integer,1)),0)
      from jsonb_each_text(e->'holdings'))>1
  ) then raise exception 'Duplicate unique item'; end if;
  insert into mistlock.inventory(game,item,holder,holder_kind,quantity)
    select g,e->>'id',h.key,r.kind,h.value::integer
    from jsonb_array_elements(w->'entries') e
    cross join lateral jsonb_each_text(e->'holdings') h
    left join mistlock.entries r on r.game=g and r.id=h.key
    where e->>'kind'='item';
  insert into mistlock.visits as old (game,source,place,arrival,departure,observation)
    select g,v.source,v.place,v.arrival,v.departure,v.observation from jsonb_to_recordset(w->'visits')
      v(source uuid,place text,arrival bigint,departure bigint,observation text)
    on conflict(game,source) do update set arrival=excluded.arrival, departure=excluded.departure,
      place=excluded.place, observation=excluded.observation
    where (old.arrival,old.departure,old.place,old.observation) is distinct from
      (excluded.arrival,excluded.departure,excluded.place,excluded.observation);
end $$;

create function mistlock.world(g uuid) returns jsonb language sql stable set search_path = '' as $$
select jsonb_build_object('clock',b.clock,'combatRound',b.combat_round,'scene',b.scene,'entries',coalesce((
  select jsonb_agg(case when e.kind='item' then e.facts || jsonb_build_object('holdings',coalesce((
      select jsonb_object_agg(i.holder,i.quantity) from mistlock.inventory i
      where i.game=g and i.item=e.id),'{}')) else e.facts end order by e.id)
  from mistlock.entries e where e.game=g),'[]'),'visits',coalesce((
    select jsonb_agg(to_jsonb(v)-'game' order by v.arrival) from mistlock.visits v where v.game=g),'[]'))
from mistlock.books b where b.game=g
$$;

-- Preserve a charge in flight while the player keeps reading or changes tabs.
create function mistlock.protect_check() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from mistlock.books b where b.game=old.id and b.expires>now()) then
    raise exception 'Campaign is finishing a turn' using errcode='PT409';
  end if;
  return old;
end $$;
create trigger protect_journal_usage before delete on public.campaigns
  for each row execute function mistlock.protect_check();

-- The application checks the server-only key AND uses the caller's auth.uid().
-- No service role and no direct grants on the private schema.
create function public.mistlock_journal(game uuid, credential text, op text, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g alias for $1;
  actor uuid := auth.uid();
  b mistlock.books%rowtype;
  point mistlock.safe_points%rowtype;
  destination uuid;
  returning_safe boolean;
  through_pos bigint;
  reply public.messages%rowtype;
  last_pos bigint;
  scan boolean := coalesce((payload->>'scan')::boolean,false);
  ticket uuid;
  memory mistlock.turn_memory%rowtype;
  t jsonb;
begin
  if not exists(select from mistlock.server_key where key=credential)
    or not exists(select from public.campaigns c where c.id=g and c.owner_id=actor)
  then raise exception 'Journal unavailable' using errcode='PT404'; end if;
  if op in ('claim','branch') then
    perform 1 from public.campaigns c where c.id=g for update;
  end if;
  if op in ('edit','decision','accept','draft') then
    perform 1 from public.campaigns c where c.id=g for update;
    if exists(select from public.messages m where m.campaign_id=g and m.status='pending')
      then raise exception 'Finish this turn first' using errcode='PT409'; end if;
  end if;
  select * into strict b from mistlock.books x where x.game=g for update;
  select coalesce(max(m.position),0) into last_pos from public.messages m
    where m.campaign_id=g and m.role='assistant' and m.status='complete';
  if op='branch' then
    select * into reply from public.messages m where m.campaign_id=g and m.position=last_pos;
    if reply.ending is not true or payload->>'mode' is null or payload->>'mode' not in ('safe','hero')
    then raise exception 'Only an ended adventure can branch' using errcode='PT409'; end if;
    destination := (payload->>'destination')::uuid;
    returning_safe := payload->>'mode'='safe';
    if returning_safe then
      select * into point from mistlock.safe_points p where p.game=g;
    end if;
    through_pos := case when returning_safe then coalesce(point.through_position,0) else last_pos end;
    insert into public.campaigns(id,owner_id,title,manual_title,dm_model,ruleset,house_rules,custom_rules,recover_rules)
      select destination,actor,left(c.title,80) || case when returning_safe then ' · Return' else ' · New hero' end,
        true,c.dm_model,coalesce(point.ruleset,c.ruleset),coalesce(point.house_rules,c.house_rules),
        coalesce(point.custom_rules,c.custom_rules),false from public.campaigns c where c.id=g;
    -- Positions and turn IDs are campaign-scoped. Retain source links and
    -- correction boundaries. Never copy usage, leases or pending proposals.
    insert into public.messages(campaign_id,turn_id,position,role,content,rolls,dm_model,
      ruleset,rules_revision,active_rules,rule_draft,decision,successor,inherited)
      overriding system value
      select destination,m.turn_id,m.position,m.role,m.content,m.rolls,m.dm_model,
        m.ruleset,m.rules_revision,m.active_rules,m.rule_draft,m.decision,m.successor or m.ending,true
      from public.messages m where m.campaign_id=g and m.status='complete' and m.position<=through_pos
      order by m.position;
    update mistlock.books x set edition=b.edition,
      checkpoint=case when returning_safe then through_pos else b.checkpoint end where x.game=destination;
    if returning_safe and through_pos>0 then
      perform mistlock.save_world(destination,point.world);
      insert into mistlock.safe_points values(destination,through_pos,point.world,point.ruleset,point.house_rules,point.custom_rules);
    elsif not returning_safe then
      perform mistlock.save_world(destination,mistlock.world(g));
      if b.checkpoint=last_pos then perform mistlock.retire_hero(destination); end if;
    end if;
    return jsonb_build_object('id',destination,'restart',through_pos=0);
  end if;
  if op='read' then
    return jsonb_build_object('world',mistlock.world(g),'revision',b.revision,'edition',b.edition,
      'choice',b.choice,'latest',last_pos,'checkpoint',b.checkpoint,'behind',last_pos>b.checkpoint,
      'unchecked',(select coalesce(jsonb_agg(m.position order by m.position),'[]'::jsonb)
        from public.messages m where m.campaign_id=g and m.role='assistant'
        and m.status='complete' and m.position>b.checkpoint),
      'draft',b.draft,'total',(select count(*) from public.messages m where m.campaign_id=g
        and m.role='assistant' and m.position<=b.boundary),
      'remaining',(select count(*) from public.messages m where m.campaign_id=g
        and m.role='assistant' and m.position>b.scanned and m.position<=b.boundary));
  elsif op='templates' then
    return (select coalesce(jsonb_agg(r.template),'[]') from (
      select x.template from mistlock.templates x where x.owner_id=actor and x.family=payload->>'family'
      and exists(select from jsonb_array_elements_text(payload->'terms') term
        where x.template->'terms' ? term) order by x.identity_key limit 10
    ) r);
  elsif op in ('pin','source') then
    if not exists(select from public.messages m where m.campaign_id=g and m.turn_id=(payload->>'turn')::uuid
      and m.role='assistant' and m.status='pending' and m.attempt=(payload->>'attempt')::uuid)
    then raise exception 'Turn changed' using errcode='PT409'; end if;
    if op='pin' then
      insert into mistlock.turn_memory values(g,(payload->>'turn')::uuid,payload->'context','[]')
        on conflict on constraint turn_memory_pkey do nothing;
    else
      update mistlock.turn_memory x set sources=x.sources || jsonb_build_array(payload->'entry')
        where x.game=g and x.turn=(payload->>'turn')::uuid;
    end if;
    select * into memory from mistlock.turn_memory x where x.game=g and x.turn=(payload->>'turn')::uuid;
    return to_jsonb(memory);
  elsif op='reference' then
    if payload ? 'entry' then
      insert into mistlock.references_used values(b.edition,payload->>'topic',payload->'entry',now())
        on conflict (edition,topic) do update set entry=excluded.entry,verified_at=now();
    end if;
    return (select x.entry || jsonb_build_object('stale', x.verified_at < now()-interval '90 days')
      from mistlock.references_used x where x.edition=b.edition and x.topic=payload->>'topic');
  elsif op='claim' then
    if b.expires>now() or (scan and b.choice<>'scan') then return null; end if;
    select * into reply from public.messages m where m.campaign_id=g and m.role='assistant'
      and m.status='complete' and case when scan then m.position>b.scanned and m.position<=b.boundary
        else m.position>b.checkpoint end order by m.position limit 1;
    if not found then return null; end if;
    ticket:=gen_random_uuid();
    update mistlock.books x set token=ticket,expires=now()+interval '90 seconds',
      target=reply.position,scanning=scan where x.game=g;
    return jsonb_build_object('token',ticket,'revision',b.revision,'world',case when scan then b.draft else mistlock.world(g) end,
      'reply',to_jsonb(reply),'action',(select m.content from public.messages m where m.campaign_id=g
        and m.turn_id=reply.turn_id and m.role='user'),
      'sources',coalesce((select x.sources from mistlock.turn_memory x where x.game=g and x.turn=reply.turn_id),'[]'));
  elsif op='release' then
    update mistlock.books x set token=null,expires=null where x.game=g and x.token=(payload->>'token')::uuid;
    return null;
  end if;
  if b.revision is distinct from (payload->>'revision')::bigint
  then raise exception 'Journal changed' using errcode='PT409'; end if;
  if op='finish' then
    if b.token is null or b.token is distinct from (payload->>'token')::uuid
    then raise exception 'Check changed' using errcode='PT409'; end if;
    if b.scanning then
      update mistlock.books x set scanned=b.target,draft=payload->'world',
        choice=case when b.target=b.boundary then 'review' else 'scan' end where x.game=g;
    else
      perform mistlock.save_world(g,payload->'world');
      update mistlock.books x set checkpoint=b.target where x.game=g;
      select * into strict reply from public.messages m where m.campaign_id=g and m.position=b.target;
      if reply.successor then
        perform mistlock.retire_hero(g);
      elsif not reply.ending and payload->>'safe'='true' and coalesce((payload->'world'->>'combatRound')::int,0)=0 then
        -- Deferred corrections apply to future turns. A rewind must drop them.
        insert into mistlock.safe_points as s
          select g,b.target,jsonb_set(payload->'world','{entries}',coalesce((
              select jsonb_agg(e-'corrections') from jsonb_array_elements(payload->'world'->'entries') e),'[]')),
            coalesce(reply.ruleset,c.ruleset),
            case when reply.ruleset='d20' then coalesce(reply.rule_draft,reply.active_rules,c.house_rules) else c.house_rules end,
            case when reply.ruleset in ('player','suggest','dm') then coalesce(reply.rule_draft,reply.active_rules,c.custom_rules) else c.custom_rules end
          from public.campaigns c where c.id=g
          on conflict on constraint safe_points_pkey do update set through_position=excluded.through_position,world=excluded.world,
            ruleset=excluded.ruleset,house_rules=excluded.house_rules,custom_rules=excluded.custom_rules;
      end if;
      for t in select value from jsonb_array_elements(payload->'templates') loop
        insert into mistlock.templates values(actor,t->>'family',t->>'key',t)
          on conflict do nothing;
      end loop;
      delete from mistlock.turn_memory x using public.messages m where x.game=g
        and m.campaign_id=g and m.position=b.target and x.turn=m.turn_id;
    end if;
  elsif op='edit' or (op='accept' and b.choice='review') then
    if last_pos is distinct from (payload->>'latest')::bigint
    then raise exception 'Story changed' using errcode='PT409'; end if;
    perform mistlock.save_world(g,payload->'world');
    if b.checkpoint=last_pos then
      update mistlock.safe_points s set world=payload->'world' where s.game=g and s.through_position=last_pos;
    end if;
    if op='accept' then
      update mistlock.books x set choice='live',draft=null where x.game=g;
      for t in select value from jsonb_array_elements(payload->'templates') loop
        insert into mistlock.templates values(actor,t->>'family',t->>'key',t)
          on conflict do nothing;
      end loop;
    end if;
  elsif op='decision' and b.choice<>'live' and (not scan or b.choice='offer') then
    update mistlock.books x set choice=case when scan then 'scan' else 'live' end,
      draft=case when scan then payload->'world' else null end where x.game=g;
  elsif op='draft' and b.choice='review' then
    update mistlock.books x set draft=payload->'world' where x.game=g;
  else
    raise exception 'Journal changed' using errcode='PT409';
  end if;
  -- A concurrent edit invalidates the result, but the running check must
  -- still be able to record usage before it releases the campaign.
  update mistlock.books x set revision=x.revision+1,
    token=case when op='finish' then null else x.token end,
    expires=case when op='finish' then null else x.expires end where x.game=g;
  return 'true'::jsonb;
end $$;
revoke all on function public.mistlock_journal(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.mistlock_journal(uuid,text,text,jsonb) to authenticated;
revoke all on all tables in schema mistlock from public,anon,authenticated;
revoke all on all functions in schema mistlock from public,anon,authenticated;
