# Resala AUC Sponsorship Agent

Claude skills that take the sponsorship team from an event idea to researched,
approved sponsor prospects, and keep every sponsor conversation in one place.
Claude does the research on your own laptop, with your own Claude plan. A Head
approves everything in the **portal** before it counts:
https://resala-auc.github.io/sponsorship/

| Command | What it does |
|---|---|
| `/sponsorship-setup` | Checks that this laptop is connected to the portal, and walks you through it if not |
| `/event-brief` | Turns an event idea, notes or a proposal PDF into a structured brief |
| `/prospect-list` | Finds 15-20 companies likely to sponsor the event, each with a fit score and source links |
| `/fact-sheet` | Writes a fully sourced fact sheet on each approved company, plus the angle for this event. Reuses the shared library when a sheet is still current |
| `/log-update` | Logs a call, meeting or WhatsApp chat with a sponsor and the next step (contact details are never saved) |

How it flows: `/event-brief` → Head approves → `/prospect-list` → Head approves
(unticks weak ones) → `/fact-sheet` → Head checks sources and approves → the team
reaches out and logs each conversation with `/log-update`.

## What you need

- **Claude Code** (the terminal app). Install it from https://claude.ai/code
- **A Claude Pro or Max plan.** The research uses Claude's web search.
- **A place on the team.** The President adds your Google account in the portal.
- About 5 minutes.

## Install and connect

1. In the portal, sign in, open **Connect Claude**, name this laptop, click
   **Make a connection** and **Copy**.
2. Open a terminal (macOS/Linux) or PowerShell (Windows) and paste **one** of these.
   It installs the plugin, then asks for the connection (hidden as you paste):

   **macOS / Linux**
   ```bash
   curl -fsSL https://raw.githubusercontent.com/resala-auc/resala-auc.github.io/main/plugins/sponsorship/setup.sh | bash
   ```
   **Windows (PowerShell)**
   ```powershell
   irm https://raw.githubusercontent.com/resala-auc/resala-auc.github.io/main/plugins/sponsorship/setup.ps1 | iex
   ```
   **Or by hand**, inside Claude Code:
   ```
   /plugin marketplace add resala-auc/resala-auc.github.io
   /plugin install sponsorship@resala-auc
   /plugin configure sponsorship@resala-auc
   ```
3. Start a **new** Claude Code session (`claude`) and type `/sponsorship-setup`. It
   tells you who you're connected as.

The connection is stored in your computer's secure credential store. **Never paste
it into a Claude chat.** If you do, revoke it on the Connect Claude page and make a
new one. Connections last 90 days; lost a laptop? Revoke its connection there.

## Rules the skills follow, and you should too

- Every fact has a link. Heads click through the sources before approving.
- Claude never sends or saves contact details (names, emails, phones). The server
  refuses them in drafts and strips them from updates. Add contacts in the portal,
  where only the team sees them.
- "Unknowns" means the information wasn't found. Don't fill the gaps with guesses.
- Nothing Claude saves reaches the library or pipeline until a Head approves it.

## Roles

| Role | Can |
|---|---|
| viewer | Read the portal (no contact details) and use Claude read-only |
| member | Run every skill, edit contacts and notes, own prospects |
| head | Everything a member can, plus approve or reject drafts and manage events |
| admin | The President: everything, plus adding people and setting roles |

## Updating

```
claude plugin marketplace update resala-auc
claude plugin update sponsorship@resala-auc
```
Then restart Claude Code.

## Problems

| Problem | Fix |
|---|---|
| `claude: command not found` | Install Claude Code, open a new terminal, and run `claude` once to sign in |
| The skills don't appear after installing | Quit Claude Code completely and start it again |
| "connection is missing, expired or revoked" | Make a new connection in the portal, `/plugin configure sponsorship@resala-auc`, restart |
| "Only a Head… can" | Your role doesn't allow that; ask the President |
| "switched off for maintenance" | The system is paused; try later |
| Claude can't search the web | Check that your plan is Pro or Max |

---

## For maintainers

**Pieces.** Portal: `sponsorship/index.html` (GitHub Pages). Server:
`supabase/functions/sponsorship-api/` (one Supabase Edge Function: the portal API,
the Claude connector at `/mcp`, and the nightly Sheet copy). Database:
`supabase/migrations/20261201000000_sponsorship.sql` (tables `sp_*`, row-level
security on with no policies; only the function can read them).

**First deploy** (once):
1. `supabase db push` (applies the migration).
2. Set the function's secrets (`supabase secrets set ...`):
   - `SPONSORSHIP_SESSION_SECRET`: 32+ random characters (`openssl rand -base64 48`)
   - `SPONSORSHIP_CRON_SECRET`: random; also add it as the GitHub repo secret of the same name
   - `SPONSORSHIP_SHEET_ID`: the Google Sheet for the read-only copy, shared with the service account as Editor
   - Already set for other tools: `GOOGLE_SIGNIN_CLIENT_ID`, `GOOGLE_SERVICE_ACCOUNT_KEY`
   - Optional: `SPONSORSHIP_STALE_DAYS` (default 90)
3. `supabase functions deploy sponsorship-api` (its `verify_jwt = false` is in `supabase/config.toml`).
4. Make the President admin:
   `SUPABASE_DB_URL='postgresql://...' deno run --no-config -A scripts/sponsorship-seed-admin.ts president@... "Name"`
5. Push to `main` so GitHub Pages serves the portal and the plugin files.

**Kill switch.** `supabase secrets set SPONSORSHIP_API_DISABLED=true` stops the
portal API and the connector at once (set it back to `false` to resume).

**Tests.** Unit: `deno test --no-config supabase/functions/sponsorship-api/tests/unit.test.ts`.
Integration (needs `supabase start`):
`SPONSORSHIP_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres deno test --no-config -A supabase/functions/sponsorship-api/tests/integration.test.ts`.
CI runs both (`.github/workflows/sponsorship-tests.yml`).

**Skill evals.** See `evals/README.md`.
