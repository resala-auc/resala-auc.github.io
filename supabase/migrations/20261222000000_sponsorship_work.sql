-- Portal restructure, slice 1 ("My work").
--
-- 1. Money per company in an event: the amount agreed (EGP) and a note for
--    in-kind support. The event's target is the approved brief's money_egp.
-- 2. Who put a company on an event and how: by hand in the portal, or from an
--    approved prospect list. Rows from before this migration stay null
--    ("added earlier").
-- 3. Done / Snooze on to-dos. To-dos are computed from the data on each load
--    (lib/todos.ts); only a person's Done or Snooze is stored. Each mark keeps
--    the "cause" it was made against, so a to-do comes back when its cause
--    changes (a new follow-up window, a newer update, a new missing item...).
--    One person's Done clears it for the whole team.

alter table sp_prospects
  add column amount_egp   numeric(12, 0) check (amount_egp >= 0),
  add column in_kind_note text not null default '' check (length(in_kind_note) <= 500),
  add column added_by     text references sp_users(email) on update cascade,
  add column added_via    text check (added_via in ('manual', 'prospect_list'));

-- "Mine" on My work: companies a person owns.
create index sp_prospects_owner on sp_prospects (owner_email) where removed_at is null;

create table sp_task_marks (
  task_key   text primary key check (length(task_key) <= 200),  -- "<rule>:<prospect|draft|event id>"
  cause      text not null check (length(cause) <= 500),        -- what the to-do was about when marked
  state      text not null check (state in ('done', 'snoozed')),
  until      timestamptz,                                       -- snooze end; null for done
  by_email   text not null references sp_users(email) on update cascade,
  at         timestamptz not null default now(),
  check ((state = 'snoozed') = (until is not null))
);

alter table sp_task_marks enable row level security;
revoke all on table sp_task_marks from anon, authenticated;
