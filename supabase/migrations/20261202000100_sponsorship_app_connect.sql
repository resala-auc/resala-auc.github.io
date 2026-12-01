-- Sponsorship Phase 2: connecting from the Claude app (claude.ai / Desktop)
-- with a Google sign-in instead of a pasted key (OAuth 2.1 with PKCE).

-- Apps that registered themselves (Claude does this automatically).
create table sp_oauth_clients (
  client_id      text primary key,
  client_name    text not null default '',
  redirect_uris  text[] not null,
  created_at     timestamptz not null default now(),
  last_used_at   timestamptz
);

-- One-time codes handed back after the person approves in the portal.
create table sp_oauth_codes (
  code_hash       text primary key,          -- sha-256; the code itself is never stored
  client_id       text not null references sp_oauth_clients(client_id) on delete cascade,
  email           text not null references sp_users(email) on update cascade on delete cascade,
  redirect_uri    text not null,
  code_challenge  text not null,             -- PKCE S256
  expires_at      timestamptz not null,
  used_at         timestamptz
);

-- App connections live next to pasted keys, so the Setup page lists and
-- revokes both, and the live role check applies to both. An app's access
-- token lasts an hour; its refresh token keeps it connected (rotated on use).
alter table sp_tokens add column kind text not null default 'key' check (kind in ('key', 'app'));
alter table sp_tokens add column client_id text references sp_oauth_clients(client_id) on delete cascade;
alter table sp_tokens add column refresh_hash text unique;
alter table sp_tokens add column refresh_expires_at timestamptz;
-- The refresh token it replaced: if that one shows up again later, it was
-- copied by someone, so the connection is shut down (reuse detection).
alter table sp_tokens add column prev_refresh_hash text;
alter table sp_tokens add column rotated_at timestamptz;
create index sp_tokens_prev_refresh on sp_tokens (prev_refresh_hash) where prev_refresh_hash is not null;

do $$
declare t text;
begin
  foreach t in array array['sp_oauth_clients', 'sp_oauth_codes']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
  end loop;
end $$;
