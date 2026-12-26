-- Only new campaigns without an explicit selection use the new default.
alter table public.campaigns alter column dm_model set default 'gpt-6.2-sol';
