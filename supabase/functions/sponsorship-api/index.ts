// Sponsorship API: the shared store behind the sponsorship portal and the
// Claude connector (MCP). Deployed with verify_jwt = false; every route does
// its own auth.
//
//   POST /sponsorship-api/mcp          Claude connector   Bearer rsp_<personal token>
//   POST /sponsorship-api/portal       portal JSON API    Bearer sp1.<session>  (action "signin" excepted)
//   POST /sponsorship-api/cron/export  nightly Sheet copy x-cron-secret header
//   GET  /sponsorship-api/health
//   GET  /sponsorship-api/config       public: Google sign-in client id
//
// Env: SUPABASE_DB_URL (automatic), GOOGLE_SIGNIN_CLIENT_ID, SPONSORSHIP_SESSION_SECRET,
// SPONSORSHIP_CRON_SECRET, SPONSORSHIP_SHEET_ID, GOOGLE_SERVICE_ACCOUNT_KEY,
// SPONSORSHIP_STALE_DAYS (default 90), SPONSORSHIP_API_DISABLED (kill switch: "true").
import { serve } from "./lib/server.ts";

Deno.serve(serve);
