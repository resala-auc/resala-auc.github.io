-- Decks are reviewed as slides: Claude builds the file before approval and it
-- is attached to the draft. Approving the draft makes that file the deck.
alter table sp_drafts
  add column file_url text,
  add column file_at timestamptz;
