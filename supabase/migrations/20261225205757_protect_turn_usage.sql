-- The first reply is playable while its title is being generated. Protect
-- usage writes even if the player deletes from another tab. A crashed request
-- must not prevent deletion forever.
alter table public.messages add column title_pending_until timestamptz;
grant update (title_pending_until) on public.messages to authenticated;

create function public.mistlock_guard_delete() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (
    select 1 from public.messages where campaign_id = old.id
      and ((status = 'pending' and started_at > now() - interval '110 seconds')
        or title_pending_until > now())
  ) then
    raise exception 'Campaign is finishing a turn' using errcode = 'PT409';
  end if;
  return old;
end;
$$;
revoke all on function public.mistlock_guard_delete() from public, anon, authenticated;
create trigger protect_turn_usage before delete on public.campaigns
  for each row execute function public.mistlock_guard_delete();
