-- Sponsorship Phase 2: usage limits, and the real date of a logged conversation.

-- One row per (who + what + window). Counted with an upsert, so it is safe
-- under concurrent requests. Old rows are deleted by the nightly job.
create table sp_rate (
  bucket        text not null,          -- e.g. "save|minute|someone@aucegypt.edu"
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (bucket, window_start)
);
create index sp_rate_window on sp_rate (window_start);

alter table sp_rate enable row level security;
revoke all on table sp_rate from anon, authenticated;

-- When the call/chat happened (an old WhatsApp thread logged today keeps its date).
alter table sp_updates add column happened_on date;
update sp_updates set happened_on = (created_at at time zone 'Africa/Cairo')::date where happened_on is null;
alter table sp_updates alter column happened_on set not null;
alter table sp_updates alter column happened_on set default ((now() at time zone 'Africa/Cairo')::date);
