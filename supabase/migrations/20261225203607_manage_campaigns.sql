-- The existing own_campaigns policy restricts both operations to the owner.
alter table public.campaigns add column manual_title boolean not null default false;
grant update (manual_title), delete on public.campaigns to authenticated;

-- Messages cascade on delete. Keep only detached usage records for project
-- spending reports. The own_usage policy hides them from all players.
alter table public.ai_usage
  drop constraint ai_usage_campaign_id_fkey,
  alter column campaign_id drop not null,
  add constraint ai_usage_campaign_id_fkey foreign key (campaign_id)
    references public.campaigns(id) on delete set null;
