-- One deck file per company and event: the server remembers the file by its
-- Drive id, so a new version is written into the same file (same link) even
-- after the company or event is renamed, or the deck text was re-approved
-- without slides. Filled in from today's links.
alter table sp_prospects add column deck_file_id text;

update sp_prospects
set deck_file_id = substring(deck_url from '/d/([A-Za-z0-9_-]{10,})')
where deck_url is not null;
