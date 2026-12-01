-- Sponsorship agent (Phase 1): the shared store behind the sponsorship portal
-- and the Claude connector. Only the `sponsorship-api` edge function touches
-- these tables, connecting as the database owner through SUPABASE_DB_URL.
--
-- Security: every table has row-level security ON and NO policies, and the
-- anon/authenticated roles lose all grants. Supabase's auto-generated REST API
-- therefore returns nothing for these tables, even to someone holding the
-- project's anon key. sp_prospects holds sponsor contact details.
--
--   sp_users ──< sp_tokens            people and their Claude connector tokens
--   sp_events ──< sp_prospects >── sp_companies ──< sp_fact_sheets
--                     └──< sp_updates                 (call / WhatsApp summaries)
--   sp_drafts: everything Claude saves waits here until a head approves it
--   sp_exports: runs of the read-only Google Sheet mirror

create table sp_users (
  email       text primary key check (email = lower(email)),
  name        text not null default '',
  role        text not null check (role in ('admin', 'head', 'member', 'viewer')),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table sp_tokens (
  id            uuid primary key default gen_random_uuid(),
  token_hash    text not null unique,          -- sha-256 of the token; the token itself is never stored
  email         text not null references sp_users(email) on update cascade,
  label         text not null default '',
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz,
  last_used_at  timestamptz
);

create index sp_tokens_email on sp_tokens (email);

create table sp_events (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title        text not null,
  event_date   date,
  brief        jsonb,                          -- set when an event_brief draft is approved
  status       text not null default 'planning' check (status in ('planning', 'active', 'done')),
  owner_email  text references sp_users(email) on update cascade,
  archived     boolean not null default false,
  created_at   timestamptz not null default now()
);

create table sp_companies (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  domain                text not null unique,  -- normalized; e.g. "scbank.com.eg" or "nestle.com-egypt"
  sector                text not null default '',
  previously_sponsored  boolean not null default false,
  approved              boolean not null default false,  -- false until a head approves it in a list or sheet
  archived              boolean not null default false,
  created_at            timestamptz not null default now()
);

create table sp_fact_sheets (
  id           uuid primary key,               -- = the approving draft's id, so a retried approval cannot duplicate
  company_id   uuid not null references sp_companies(id),
  sheet        jsonb not null,
  verified_by  text not null references sp_users(email) on update cascade,
  verified_at  timestamptz not null default now(),
  stale_after  timestamptz not null
);
create index sp_fact_sheets_current on sp_fact_sheets (company_id, verified_at desc);

create table sp_prospects (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references sp_events(id),
  company_id      uuid not null references sp_companies(id),
  fit_score       smallint check (fit_score between 1 and 5),
  why_fit         text not null default '',
  sponsor_type    text not null default '' check (sponsor_type in ('', 'money', 'in-kind', 'both')),
  angle           text not null default '',
  stage           text not null default 'approved'
                  check (stage in ('approved', 'contacted', 'in_discussion', 'deck_sent', 'won', 'lost')),
  proposed_stage  text check (proposed_stage in ('approved', 'contacted', 'in_discussion', 'deck_sent', 'won', 'lost')),
  owner_email     text references sp_users(email) on update cascade,
  last_contact    date,
  contact_name    text not null default '',    -- typed by people in the portal; never sent to Claude
  contact_email   text not null default '',
  contact_phone   text not null default '',
  notes           text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (event_id, company_id)
);
create index sp_prospects_event on sp_prospects (event_id);
create index sp_prospects_company on sp_prospects (company_id);

create table sp_updates (
  id              uuid primary key default gen_random_uuid(),
  prospect_id     uuid not null references sp_prospects(id),
  author_email    text not null references sp_users(email) on update cascade,
  summary         text not null,
  next_step       text not null default '',
  next_step_date  date,
  proposed_stage  text check (proposed_stage in ('approved', 'contacted', 'in_discussion', 'deck_sent', 'won', 'lost')),
  created_at      timestamptz not null default now()
);
create index sp_updates_prospect on sp_updates (prospect_id, created_at desc);

create table sp_drafts (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null check (kind in ('event_brief', 'prospect_list', 'fact_sheet', 'prospect_angle')),
  event_id       uuid not null references sp_events(id),
  company_id     uuid references sp_companies(id),
  payload        jsonb not null,                  -- exactly what Claude saved (kept for evals)
  approved_payload jsonb,                         -- what the head approved, after edits/removals
  status         text not null default 'awaiting_approval'
                 check (status in ('awaiting_approval', 'approved', 'rejected', 'superseded')),
  reject_reason  text not null default '',
  created_by     text not null references sp_users(email) on update cascade,
  created_via    text not null default 'claude-code',
  reviewed_by    text references sp_users(email) on update cascade,
  edited         boolean not null default false,  -- the head changed the payload before approving
  removed_count  integer not null default 0,      -- prospects the head unticked before approving
  created_at     timestamptz not null default now(),
  reviewed_at    timestamptz
);
create index sp_drafts_status_event on sp_drafts (status, event_id);
create index sp_drafts_latest on sp_drafts (kind, event_id, company_id, created_at desc);

create table sp_exports (
  id           uuid primary key default gen_random_uuid(),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  ok           boolean,
  error        text not null default '',
  triggered_by text not null default ''
);

-- Lock everything down: RLS on with no policies, and no grants for API roles.
do $$
declare t text;
begin
  foreach t in array array['sp_users', 'sp_tokens', 'sp_events', 'sp_companies', 'sp_fact_sheets',
                           'sp_prospects', 'sp_updates', 'sp_drafts', 'sp_exports']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
end $$;
