-- Keep the summary and recent log consistent without transferring the whole history.
create function public.mistlock_cost(game uuid)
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
      where m.campaign_id = game and m.role = 'assistant' and m.status = 'complete'
        and not exists (select 1 from calls d where d.turn_id = m.turn_id and d.task = 'dm')
    ),
    count(u.id),
    coalesce((select jsonb_agg(r order by r.id desc)
      from (select * from calls order by id desc limit 5) r), '[]'::jsonb)
  from public.campaigns c left join calls u on true
  where c.id = game
  group by c.id;
$$;

revoke all on function public.mistlock_cost(uuid) from public, anon, authenticated;
grant execute on function public.mistlock_cost(uuid) to authenticated;
