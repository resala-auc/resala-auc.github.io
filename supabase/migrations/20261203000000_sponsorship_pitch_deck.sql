-- Sponsorship Phase 3: the later pipeline stages.
--   general pitch      one per event, written by Claude, approved by a Head
--   discussion details what a sponsor said they care about and worried about
--   personalized deck  one per prospect, approved by a Head, then made into
--                      Google Slides from the portal

alter table sp_drafts drop constraint sp_drafts_kind_check;
alter table sp_drafts add constraint sp_drafts_kind_check check (kind in (
  'event_brief', 'prospect_list', 'fact_sheet', 'prospect_angle', 'general_pitch', 'personalized_deck'));

-- The approved general pitch (set when a general_pitch draft is approved).
alter table sp_events add column pitch jsonb;

-- Structured notes from a sponsor discussion: their priorities, objections,
-- what they asked for, budget signals. Empty for a plain update.
alter table sp_updates add column details jsonb not null default '{}'::jsonb;

-- The approved deck content for this prospect, and the Google Slides file made
-- from it. A newly approved deck clears the link, so the file is made again.
alter table sp_prospects add column deck jsonb;
alter table sp_prospects add column deck_draft_id uuid references sp_drafts(id);
alter table sp_prospects add column deck_url text;
alter table sp_prospects add column deck_made_at timestamptz;
-- Set while the Slides file is being made, so two clicks can't make two files.
alter table sp_prospects add column deck_started_at timestamptz;
