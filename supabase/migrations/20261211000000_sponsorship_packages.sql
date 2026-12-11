-- Sponsorship packages: the tiers and in-kind packages an event offers,
-- drafted after the brief (and optionally reviewed after the research),
-- approved by a Head. The pitch sells them; each deck adapts one.

alter table sp_drafts drop constraint sp_drafts_kind_check;
alter table sp_drafts add constraint sp_drafts_kind_check check (kind in (
  'event_brief', 'prospect_list', 'fact_sheet', 'prospect_angle', 'general_pitch', 'personalized_deck',
  'sponsorship_packages'));

-- The approved packages (set when a sponsorship_packages draft is approved).
alter table sp_events add column packages jsonb;

-- Which package a prospect fits best (from the prospect list or its fact sheet).
alter table sp_prospects add column package_fit text not null default '';
