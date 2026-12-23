-- Board evaluation: one profile per Board member per semester (evaluation,
-- meeting notes, decision, self-evaluation), the 45-minute individual meetings,
-- and the anonymous feedback about the Presidential Team.
--
-- Only the `submit` edge function touches these tables, as the database owner
-- through SUPABASE_DB_URL. Row-level security is ON with no policies and the
-- API roles lose every grant, so the auto-generated REST API returns nothing.
-- Kept out of the shared Google Sheet on purpose: these answers are candid.

create table ev_profiles (
  cycle              text not null,
  email              text not null check (email = lower(email)),
  name               text not null,
  committee          text not null default '',
  role               text not null default '',

  evaluation         jsonb not null default '{}',
  evaluation_status  text not null default 'none' check (evaluation_status in ('none', 'draft', 'submitted')),
  evaluation_version integer not null default 0,
  evaluation_by      text not null default '',
  evaluation_at      timestamptz,
  reviewed_by        text not null default '',
  reviewed_at        timestamptz,

  notes              text not null default '' check (length(notes) <= 20000),
  notes_version      integer not null default 0,
  notes_by           text not null default '',
  notes_at           timestamptz,

  decision           text not null default 'Undecided' check (decision in
    ('Undecided', 'Continue in position', 'Continue under probation', 'Move to another position', 'Not continuing')),
  new_position       text not null default '' check (length(new_position) <= 200),
  decision_note      text not null default '' check (length(decision_note) <= 5000),
  decision_version   integer not null default 0,
  decision_by        text not null default '',
  decision_at        timestamptz,

  self_answers       jsonb,
  self_at            timestamptz,
  primary key (cycle, email)
);

create table ev_slots (
  id         uuid primary key default gen_random_uuid(),
  cycle      text not null,
  starts_at  timestamptz not null,
  closed     boolean not null default false,
  unique (cycle, starts_at)
);

create table ev_meetings (
  cycle          text not null,
  email          text not null,
  slot_id        uuid not null unique references ev_slots(id),  -- one person per slot
  status         text not null default 'scheduled' check (status in ('scheduled', 'done', 'no_show')),
  event_id       text not null default '',
  meet_link      text not null default '',
  invite_status  text not null default 'pending' check (invite_status in ('pending', 'sending', 'sent', 'failed')),
  invite_at      timestamptz,
  booked_by      text not null,
  booked_at      timestamptz not null default now(),
  primary key (cycle, email),
  foreign key (cycle, email) references ev_profiles (cycle, email)
);

-- Anonymous: no name, email or time. The random id is only a key.
create table ev_feedback (
  id       uuid primary key default gen_random_uuid(),
  cycle    text not null,
  answers  jsonb not null
);

-- 25 to 30 December 2026, 12-3 PM and 8-10 PM Cairo time, 45 minutes each.
-- 8-10 PM holds two full meetings, with half an hour spare at the end.
insert into ev_slots (cycle, starts_at)
select '2026-fall', (d::date + t) at time zone 'Africa/Cairo'
from generate_series(date '2026-12-25', date '2026-12-30', interval '1 day') d,
     unnest(array[time '12:00', time '12:45', time '13:30', time '14:15', time '20:00', time '20:45']) t;

do $$
declare t text;
begin
  foreach t in array array['ev_profiles', 'ev_slots', 'ev_meetings', 'ev_feedback'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
end $$;
