-- Where each sponsor stands, beyond the stage: are they interested, and when
-- did their deck go out. Set in the portal by the owner or a Head.
alter table sp_prospects
  add column interest text not null default 'unknown'
    check (interest in ('unknown', 'interested', 'maybe', 'not_interested', 'no_reply')),
  add column deck_sent_on date;

-- Prospects already at "deck sent" count as sent on their last update.
update sp_prospects set deck_sent_on = updated_at::date where stage = 'deck_sent' and deck_sent_on is null;
