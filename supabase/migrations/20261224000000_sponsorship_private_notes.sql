-- Timeline notes typed in the portal ("What happened?"). They stay in the
-- portal: Claude (store.ts, mcp.ts) and the team sheet never read them, the
-- same rule as contact details and notes. Updates logged through Claude stay
-- private = false.
alter table sp_updates add column private boolean not null default false;
