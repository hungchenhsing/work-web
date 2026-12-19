-- work-web · push the turnover register to a Google Sheet
-- Run in Supabase → SQL Editor after supabase/schema.sql. Safe to run again.
--
-- What it does
--   * When a team turnover record (registers.data.tpl = 'turnover') is inserted,
--     updated or deleted, one HTTP call is queued for the edge function
--     gsheet-turnover, which rewrites the Google Sheet.
--   * The same happens when that register's fields, roles, names or visibility
--     change, when a shared list (app_config 'main'.lists) changes, when the
--     team people directory changes a name, or when a record linked from the
--     turnover register changes (so labels stay current).
--   * The HTTP body is only {"action":"push"}. Row contents are read by the
--     edge function with the service role and shaped there. Attachments are
--     not part of that shape. No other register is written to the sheet.
--   * Private registers are never the sync source. Demo mode never reaches
--     this database, so it is unchanged.
--
-- What it does not do
--   * It does not change RLS, grants on registers/records, or existing triggers.
--   * It does not store the webhook secret in any table the app can read.
--     The secret and the function URL live in Vault. Until both are set, the
--     trigger does nothing and saves on the site behave as before.
--
-- After this script: deploy the edge function, then
--   select public.gsheet_sync_configure('https://<ref>.supabase.co/functions/v1/gsheet-turnover', '<secret>');
-- See gsheet/SETUP.md.

do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net not enabled (%). Saves still work; realtime push starts after the extension is on.', sqlerrm;
end $$;

do $$
begin
  create extension if not exists supabase_vault;
exception when others then
  raise notice 'vault not enabled (%). Enable Vault, then run gsheet_sync_configure.', sqlerrm;
end $$;

-- The one team turnover register this sync follows. Canonical id from setup
-- wins; otherwise the oldest. Same rule as pickTurnover() in gsheet/sync-logic.js.
create or replace function public.gsheet_turnover_id() returns text
language sql stable security definer set search_path = public as $$
  select r.id from public.registers r
  where r.visibility = 'team' and r.data->>'tpl' = 'turnover'
  order by (r.id = 'reg_turnover') desc, r.created_at asc nulls last, r.id asc
  limit 1
$$;

create or replace function public.gsheet_def_changed(p_old jsonb, p_new jsonb) returns boolean
language sql immutable as $$
  select p_old is null or p_new is null
    or (p_old->>'visibility') is distinct from (p_new->>'visibility')
    or (p_old->'data'->'fields') is distinct from (p_new->'data'->'fields')
    or (p_old->'data'->'roles') is distinct from (p_new->'data'->'roles')
    or (p_old->'data'->>'en') is distinct from (p_new->'data'->>'en')
    or (p_old->'data'->>'zh') is distinct from (p_new->'data'->>'zh')
    or (p_old->'data'->>'tpl') is distinct from (p_new->'data'->>'tpl')
    or (p_old->'data'->>'kind') is distinct from (p_new->'data'->>'kind')
    or (p_old->'data'->>'ownerPublish') is distinct from (p_new->'data'->>'ownerPublish')
$$;

-- True when this row change can alter the turnover sheet (values or labels).
create or replace function public.gsheet_sync_relevant(p_table text, p_op text, p_old jsonb, p_new jsonb) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  tid text := public.gsheet_turnover_id();
  rid text;
  reg_id text;
  turnover boolean;
  people boolean;
begin
  if p_table = 'app_config' then
    return coalesce(p_new->>'id', p_old->>'id') = 'main'
      and (p_op is distinct from 'UPDATE' or (p_old->'data'->'lists') is distinct from (p_new->'data'->'lists'));
  end if;

  if p_table = 'registers' then
    turnover := coalesce(p_old->'data'->>'tpl', '') = 'turnover'
      or coalesce(p_new->'data'->>'tpl', '') = 'turnover'
      or coalesce(p_old->>'id', p_new->>'id') = tid;
    people := coalesce(p_old->'data'->>'kind', p_new->'data'->>'kind') = 'people'
      and (coalesce(p_old->>'visibility', '') = 'team' or coalesce(p_new->>'visibility', '') = 'team');
    if not turnover and not people then return false; end if;
    if p_op is distinct from 'UPDATE' then return true; end if;
    return public.gsheet_def_changed(p_old, p_new);
  end if;

  if p_table = 'records' then
    if p_op = 'UPDATE'
      and (p_old->'data') is not distinct from (p_new->'data')
      and (p_old->>'register_id') is not distinct from (p_new->>'register_id') then
      return false;
    end if;
    reg_id := coalesce(p_new->>'register_id', p_old->>'register_id');
    if tid is not null and reg_id = tid then return true; end if;
    if exists (
      select 1 from public.registers r
      where r.id = reg_id and r.visibility = 'team' and r.data->>'kind' = 'people'
    ) then return true; end if;
    rid := coalesce(p_new->>'id', p_old->>'id');
    if tid is not null and rid is not null and exists (
      select 1 from public.records t
      where t.register_id = tid and position(('"' || rid || '"') in t.data::text) > 0
    ) then return true; end if;
    return false;
  end if;
  return false;
end $$;

-- Queue one request. No row data is sent. Missing Vault or pg_net leaves the
-- site working; the sheet menu can still pull a full resync.
create or replace function public.gsheet_sync_send() returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_secret text;
  v_url text;
begin
  if current_user not in ('postgres', 'supabase_admin') and pg_trigger_depth() < 1 then
    return false;
  end if;
  begin
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'gsheet_webhook_secret' limit 1;
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'gsheet_edge_url' limit 1;
  exception when others then
    return false;
  end;
  if coalesce(v_secret, '') = '' or coalesce(v_url, '') = '' or v_url not like 'https://%' then
    return false;
  end if;
  begin
    perform net.http_post(
      v_url,
      jsonb_build_object('action', 'push'),
      '{}'::jsonb,
      jsonb_build_object('Content-Type', 'application/json', 'x-gsheet-secret', v_secret),
      10000
    );
  exception when others then
    raise warning 'gsheet sync: http_post failed (SQLSTATE %). Saves are kept; use the sheet menu to resync.', sqlstate;
    return false;
  end;
  return true;
end $$;

create or replace function public.gsheet_sync_touch() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  o jsonb;
  n jsonb;
begin
  begin
    if tg_op = 'INSERT' then
      n := to_jsonb(new);
    elsif tg_op = 'DELETE' then
      o := to_jsonb(old);
    else
      o := to_jsonb(old);
      n := to_jsonb(new);
    end if;
    if public.gsheet_sync_relevant(tg_table_name, tg_op, o, n) then
      perform set_config('gsheet.sync', '1', true);
    end if;
  exception when others then
    -- a sync problem must not reject the edit
    null;
  end;
  return null;
end $$;

create or replace function public.gsheet_sync_flush() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Direct RPC does nothing. Only a real table trigger may queue a push.
  if pg_trigger_depth() < 1 then return null; end if;
  if coalesce(current_setting('ww.restoring', true), '') = '1' then return null; end if;
  if coalesce(current_setting('gsheet.sync', true), '') <> '1' then return null; end if;
  perform set_config('gsheet.sync', '', true);
  begin
    perform public.gsheet_sync_send();
  exception when others then
    null;
  end;
  return null;
end $$;

-- SQL editor only. Writes Vault; does not return the secret.
create or replace function public.gsheet_sync_configure(p_edge_url text, p_secret text) returns void
language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
begin
  if current_user not in ('postgres', 'supabase_admin') then
    raise exception 'Run this in the Supabase SQL editor' using errcode = '42501';
  end if;
  if p_edge_url is null or p_edge_url !~ '^https://' then
    raise exception 'Edge URL must start with https://' using errcode = '22023';
  end if;
  if p_secret is null or length(p_secret) < 16 or p_secret ~ '[\r\n]' then
    raise exception 'Secret must be a single line of at least 16 characters' using errcode = '22023';
  end if;
  select id into sid from vault.secrets where name = 'gsheet_webhook_secret';
  if sid is null then
    perform vault.create_secret(p_secret, 'gsheet_webhook_secret', 'work-web turnover sheet sync');
  else
    perform vault.update_secret(sid, p_secret, 'gsheet_webhook_secret', 'work-web turnover sheet sync');
  end if;
  select id into sid from vault.secrets where name = 'gsheet_edge_url';
  if sid is null then
    perform vault.create_secret(p_edge_url, 'gsheet_edge_url', 'work-web turnover sheet sync');
  else
    perform vault.update_secret(sid, p_edge_url, 'gsheet_edge_url', 'work-web turnover sheet sync');
  end if;
end $$;

-- SQL editor: queue one push (initial fill, or after a backup restore).
create or replace function public.gsheet_sync_ping() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ok boolean;
begin
  if current_user not in ('postgres', 'supabase_admin') then
    raise exception 'Run this in the Supabase SQL editor' using errcode = '42501';
  end if;
  ok := public.gsheet_sync_send();
  return jsonb_build_object('queued', ok);
end $$;

-- Editors can see whether the hook is configured. Never the secret or the URL.
create or replace function public.gsheet_sync_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_secret text;
  v_url text;
begin
  if public.my_role() not in ('admin', 'editor') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  begin
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'gsheet_webhook_secret' limit 1;
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'gsheet_edge_url' limit 1;
  exception when others then
    v_secret := null;
    v_url := null;
  end;
  return jsonb_build_object(
    'turnover_id', public.gsheet_turnover_id(),
    'edge_url_set', v_url is not null and v_url like 'https://%',
    'secret_set', v_secret is not null and length(v_secret) >= 16
  );
end $$;

revoke all on function public.gsheet_turnover_id() from public, anon, authenticated;
revoke all on function public.gsheet_def_changed(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.gsheet_sync_relevant(text, text, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.gsheet_sync_send() from public, anon, authenticated;
revoke all on function public.gsheet_sync_configure(text, text) from public, anon, authenticated;
revoke all on function public.gsheet_sync_ping() from public, anon, authenticated;
revoke all on function public.gsheet_sync_status() from public, anon;
grant execute on function public.gsheet_sync_status() to authenticated;

-- Trigger functions must be executable by whoever saves a row, or the save fails.
revoke all on function public.gsheet_sync_touch() from public, anon;
revoke all on function public.gsheet_sync_flush() from public, anon;
grant execute on function public.gsheet_sync_touch() to authenticated;
grant execute on function public.gsheet_sync_flush() to authenticated;

-- service_role bypasses RLS but not EXECUTE. Dashboard and server writes must
-- still be allowed to run the trigger, or those writes fail.
do $$ begin
  grant execute on function public.gsheet_sync_touch() to service_role;
  grant execute on function public.gsheet_sync_flush() to service_role;
exception when undefined_object then
  null;
end $$;

drop trigger if exists gsheet_sync_records_touch on public.records;
create trigger gsheet_sync_records_touch
  after insert or update or delete on public.records
  for each row execute function public.gsheet_sync_touch();
drop trigger if exists gsheet_sync_records_flush on public.records;
create trigger gsheet_sync_records_flush
  after insert or update or delete on public.records
  for each statement execute function public.gsheet_sync_flush();

drop trigger if exists gsheet_sync_registers_touch on public.registers;
create trigger gsheet_sync_registers_touch
  after insert or update or delete on public.registers
  for each row execute function public.gsheet_sync_touch();
drop trigger if exists gsheet_sync_registers_flush on public.registers;
create trigger gsheet_sync_registers_flush
  after insert or update or delete on public.registers
  for each statement execute function public.gsheet_sync_flush();

drop trigger if exists gsheet_sync_config_touch on public.app_config;
create trigger gsheet_sync_config_touch
  after insert or update or delete on public.app_config
  for each row execute function public.gsheet_sync_touch();
drop trigger if exists gsheet_sync_config_flush on public.app_config;
create trigger gsheet_sync_config_flush
  after insert or update or delete on public.app_config
  for each statement execute function public.gsheet_sync_flush();
