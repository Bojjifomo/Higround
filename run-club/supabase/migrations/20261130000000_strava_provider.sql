-- Higround Run Club: allow direct Strava OAuth connections alongside Intervals.icu.
-- Strava access+refresh tokens are stored as encrypted JSON inside Supabase Vault
-- using the existing access_token_secret_id column (never exposed to clients).

alter table public.integrations drop constraint if exists integrations_provider_check;
alter table public.integrations
  add constraint integrations_provider_check check (provider in ('intervals', 'strava'));
