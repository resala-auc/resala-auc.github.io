-- A Head can take a company off one event (kept, with who, when and why, so it
-- can be restored). Removed prospects are hidden from Claude, the counts and the
-- Sheet copy, and a later prospect list doesn't bring them back.
alter table sp_prospects
  add column removed_at timestamptz,
  add column removed_by text,
  add column removed_reason text not null default '';
