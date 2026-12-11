-- Deck files Claude builds and uploads. Claude asks for a one-time upload link
-- (get_deck_upload_link); the file it sends there goes to the team's Shared
-- Drive through the service account, and its link is saved on the prospect.

create table sp_deck_uploads (
  id            uuid primary key default gen_random_uuid(),
  token_hash    text not null unique,                -- the link's secret, hashed
  prospect_id   uuid not null references sp_prospects(id),
  deck_draft_id uuid not null references sp_drafts(id), -- the approved deck the file is built from
  created_by    text not null references sp_users(email) on update cascade,
  format        text not null check (format in ('slides', 'pptx')),
  expires_at    timestamptz not null,
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index sp_deck_uploads_prospect on sp_deck_uploads (prospect_id);

alter table sp_deck_uploads enable row level security;
revoke all on table sp_deck_uploads from anon, authenticated;
