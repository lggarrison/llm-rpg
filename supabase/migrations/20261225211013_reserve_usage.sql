-- Reserve a row with a null cost before each model call. mistlock_cost already
-- treats these rows as incomplete. Keep the owner policy and lock priced rows.
grant update (input_tokens, cached_tokens, cache_write_tokens, output_tokens, estimated_usd)
  on public.ai_usage to authenticated;
create policy finish_unpriced_usage on public.ai_usage as restrictive
  for update to authenticated using (estimated_usd is null) with check (true);
