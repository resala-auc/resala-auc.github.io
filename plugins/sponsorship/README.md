# Resala AUC Sponsorship Agent

Claude skills that take the sponsorship team from an event idea to researched,
approved sponsor prospects, a pitch, and a deck made for each company, and keep
every sponsor conversation in one place.
Claude does the research on your own laptop, with your own Claude plan. A Head
approves everything in the **portal** before it counts:
https://resala-auc.github.io/sponsorship/

| Command | What it does |
|---|---|
| `/sponsorship-setup` | Checks that this laptop is connected to the portal, and walks you through it if not |
| `/event-brief` | Turns an event idea, notes or a proposal PDF into a structured brief |
| `/sponsorship-packages` | Designs the event's money tiers and in-kind packages, priced from real costs. Run again after the research to review them |
| `/prospect-list` | Finds companies likely to sponsor the event (20-30 usually, up to 60 per list), each with a fit score, source links and the package it fits |
| `/fact-sheet` | Writes a fully sourced fact sheet on each approved company, plus the angle for this event and how to reach them (published emails, phones, LinkedIn, contact pages, each with its source). Reuses the shared library when a sheet is still current |
| `/general-pitch` | Writes the event's pitch (the story, what sponsors get, proof) and a first-contact email |
| `/log-update` | Logs a call, meeting or WhatsApp chat with a sponsor: what they care about, their objections and asks, and the next step (contact details are never saved) |
| `/personalized-deck` | Makes the deck for one company from the pitch, its fact sheet and what it said in discussions: Claude builds the designed slides and uploads them for a Head to review as slides. Approved, the deck is ready to send (Google Slides in the event's Drive folder) |
| `/update-deck` | Fixes a deck after a Head's comment (or changes an approved one), rebuilds the slides and sends them back for approval |

How it flows: `/event-brief` → Head approves → `/sponsorship-packages` → Head
approves → `/prospect-list` → Head approves (unticks weak ones) → `/fact-sheet` →
Head checks sources and approves → (optional) `/sponsorship-packages` again to
review the packages against the research → `/general-pitch` → Head approves → the team reaches out and logs each conversation
with `/log-update` → `/personalized-deck` (Claude builds the slides) → Head approves the
slides, or sends them back with a comment → `/update-deck` → approved: ready to send →
send it, and log it (`deck_sent`).

## Two ways to connect

New teammates can skip reading this: download `CLAUDE-SETUP.md` (also on the portal's
Connect Claude page), give it to Claude and say "help me set this up".

- **The Claude app** (claude.ai, the desktop app, or your phone): no install, sign in
  with Google. See [Connect the Claude app](#connect-the-claude-app) below.
- **Claude Code** (the terminal app): installs the plugin with slash commands like
  `/prospect-list`. The steps right below.

## What you need (Claude Code)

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

## Connect the Claude app

1. In Claude, open **Settings → Connectors → Add custom connector**.
2. Name it **Resala sponsorship** and use this address:
   `https://upnmxdgqdkvgzfwqaicb.supabase.co/functions/v1/sponsorship-api/mcp`
3. Click **Connect**. The portal opens: sign in with Google and click **Allow**.
4. Download the skills from the portal's **Connect Claude** page (event-brief,
   sponsorship-packages, prospect-list, fact-sheet, general-pitch, log-update,
   personalized-deck, update-deck) and upload each in **Settings →
   Capabilities → Skills**. Then ask Claude things like "build a prospect list for
   Ramadan Packs 2027".

The connection renews itself; it ends if you revoke it on the Connect Claude page, if
the President removes you, or after 90 days without use.

## Rules the skills follow, and you should too

- Every fact has a link. Heads click through the sources before approving.
- Claude saves only **published** contact details: in a fact sheet's "How to reach
  them", each with the page it was published on (never a guessed email). Contacts the
  team types in the portal, the team's notes, and contacts in pasted chats stay
  private: Claude never sees them (the server strips them from updates).
- "Unknowns" means the information wasn't found. Don't fill the gaps with guesses.
- Nothing Claude saves reaches the library or pipeline until a Head approves it.
- A Head can **remove a company from one event** (with a reason) from its row in the
  pipeline: it leaves the pipeline and the counts, Claude stops seeing it, and later
  prospect lists keep it off. Its history is kept; "Removed from this event" in the
  Show list puts it back. Heads can also add a library company to an event by hand.
- On Approvals, a Head can also **Remove from this event** on a company's fact sheet,
  angle or deck: no comment needed, it closes the draft and takes the company off the
  event (put it back the same way). Rejecting a draft so Claude redoes it still needs a
  comment saying what to fix.
- **Admins can edit any approved data** in the portal: the event brief, packages,
  general pitch, a company's fact sheet (including "How to reach them"), its angle and
  its deck text (✎ Edit links). The same rules as Claude's drafts apply, so private
  contacts are still refused. Saving makes a new approved version straight away;
  "Earlier versions" in the editor restores any older one. A deck that already has
  slides is changed through Claude instead (`/update-deck`), so the slides match.
- **Admins can add a company by hand** (Companies → + Add a company), optionally
  straight onto an event, and rename a company or change its sector.

## Roles

| Role | Can |
|---|---|
| viewer | Read the portal (no private contacts or notes) and use Claude read-only |
| member | Run every skill, edit contacts and notes, own prospects |
| head | Everything a member can, plus approve or reject drafts and manage events |
| admin | Everything: edit approved data, add companies, add people and set roles. The President gives admin to whoever needs it on the Team page |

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
| "That's 30 saves in a minute" (or 300 a day, or 5 new events) | A safety limit against runaway sessions; wait and retry. Normal work never hits it |
| Claude can't search the web | Check that your plan is Pro or Max |

---

## For maintainers

**Pieces.** Portal: `sponsorship/index.html` (GitHub Pages). Server:
`supabase/functions/sponsorship-api/` (one Supabase Edge Function: the portal API,
the Claude connector at `/mcp`, and the nightly Sheet copy). Database:
`supabase/migrations/20261201000000_sponsorship.sql` (tables `sp_*`, row-level
security on with no policies; only the function can read them), plus Phase 2's
`20261202000000_sponsorship_limits.sql` (usage counters, conversation dates) and
`20261202000100_sponsorship_app_connect.sql` (Claude app connections), and Phase 3's
`20261203000000_sponsorship_pitch_deck.sql` (general pitch, discussion details, decks), and
`20261211000000_sponsorship_packages.sql` (packages, the package each prospect fits), and
`20261212000000_sponsorship_deck_upload.sql` (one-time deck upload links).
Google sign-in, sessions and the service-account login live in
`supabase/functions/_shared/google-auth.ts`, shared with the `submit` function;
`_shared/shared.test.ts` pins them to submit's original behaviour.

**Claude app connections (OAuth 2.1).** `lib/oauth.ts`. Claude finds the sign-in
through the 401's `resource_metadata` header, registers itself, sends the person to
the portal (`?connect=...`) to sign in and click Allow, and swaps the one-time code
(with PKCE) for a 1-hour access token plus a rotating 90-day refresh token. Codes can
only go back to `https://claude.ai/api/mcp/auth_callback` (or `claude.com`) or a
Claude Code `http://localhost/callback`. App connections are `sp_tokens` rows with
`kind = 'app'`; they show and revoke on the Connect Claude page like keys.

**Limits** (`lib/limits.ts`): per person 30 saves a minute and 300 a day, 120 reads a
minute, 5 new events a day; per IP 60 sign-ins and 30 connection requests a minute.
Counters live in `sp_rate`; the nightly job prunes them.

**Deck files** (`lib/deckupload.ts`). After a Head approves a deck, Claude builds a
designed `.pptx` by the skill's Design rules, asks `get_deck_upload_link` for a
one-time link (10 minutes, one approved deck, only the owner, the deck's author or a
Head), and PUTs the file there. The server checks it's a PowerPoint (15 MB max),
puts it in the event's folder inside the deck folder (made the first time) as the
service account (converted to Google Slides, or kept as .pptx), and saves the link on
the prospect. **One file per company and event:** the server remembers each deck's
Drive file (`sp_prospects.deck_file_id`) and writes every new version into it, so
the link, sharing and Drive's version history never change, even after the company
or event is renamed (the file is renamed and moved to match). Slides waiting for
review are a separate "(for review)" file, so a sponsor's link never shows unapproved
slides; approving copies them into the deck file and trashes the review copy (so does
sending them back). If Drive refuses something (for example the service account isn't
**Content manager** on the Shared Drive), the reply to Claude and the portal says so
and what to fix, instead of leaving duplicates silently. If the deck's file is gone
or can't take the new content, the new version becomes the file and the reply says
the link changed. "Tidy the decks folder" (Companies page, Heads) moves existing
decks into their event folders and trashes duplicates. The link's secret is stored
hashed and works once; a newer approved deck makes old links fail. In the Claude
app, code execution must be allowed to reach `upnmxdgqdkvgzfwqaicb.supabase.co`
(Settings → Capabilities); otherwise Claude hands over the file to drag into Drive.
Claude Code needs nothing extra (LibreOffice and the fonts Bebas Neue and Montserrat
make Claude's visual check of each slide better).

**Google Slides decks** (`lib/slides.ts`), the backup: "Or make a quick plain Google Slides version" on a
prospect draws its approved deck in a plainer fixed layout. Both use a folder on a
**Shared Drive** as the service account (it has no Drive storage of its own, so a
folder in someone's My Drive fails). Setup, once:
1. In the Google Cloud project of the service account, enable the **Google Slides
   API** (and the Google Drive API, if it isn't on yet).
2. Make a Shared Drive (or use the club's), add a folder for decks, and add the
   service account's email as **Content manager**. The Head and the team get access
   through the Shared Drive.
3. `supabase secrets set SPONSORSHIP_DECK_FOLDER_ID=<the folder's id, from its URL>`

**How decks look.** Decks Claude builds follow the Design rules in the
personalized-deck skill (navy and gold, Bebas Neue and Montserrat, from the Back to
School × Arrw proposal). The backup button's decks are drawn in the Resala AUC brand (`The brand System/`):
deep blue `#27328a` titles, orange `#ff9933` accents, Fredoka One / Roboto Slab /
Noto Sans, and the round logo on every slide (served from
`/sponsorship/resala-logo.png` on the site). If someone shares an event's flyer or
design with `/event-brief` or `/personalized-deck`, Claude reads its colors into a
`theme`; the deck then blends the two: the event's colors lead the cover, side bars
and highlights, while Resala's blue titles, fonts and logo stay. Text colors are
picked for contrast, so any palette stays readable. A deck's own theme wins over
the brief's.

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

**Later deploys.** `supabase db push`, then `supabase functions deploy sponsorship-api`
(and `submit` too when `_shared/` changed), then push to `main`.

**Tests.** Unit: `deno test --no-config supabase/functions/sponsorship-api/tests/unit.test.ts`.
Shared helpers: `deno test --no-config -A supabase/functions/_shared/shared.test.ts`.
Integration (needs `supabase start`):
`SPONSORSHIP_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres deno test --no-config -A supabase/functions/sponsorship-api/tests/integration.test.ts`.
CI runs both (`.github/workflows/sponsorship-tests.yml`).

**Skill evals.** See `evals/README.md`.
