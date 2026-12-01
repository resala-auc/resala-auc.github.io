# Resala AUC Sponsorship Agent

Claude skills that help the sponsorship team go from an event idea to researched
sponsor prospects. Claude does the web research; people decide who to contact.

| Command | What it does |
|---|---|
| `/prospect-list` | Asks for the event brief, then finds 15-20 companies likely to sponsor it, each with a fit score and a source link |
| `/fact-sheet` | Writes a one-page, fully sourced fact sheet on each chosen company, plus the angle for this event |

> **Status: Phase 0 (testing).** Results are saved as files on your own laptop, in
> `sponsorship-research/`. Phase 1 adds the shared portal, so the whole team sees the
> same library and pipeline, and the Fundraising Head approves drafts there.

## What you need

- **Claude Code** (the terminal app). Install it from https://claude.ai/code
- **A Claude Pro or Max plan.** The skills use Claude's web search.
- About 5 minutes.

## Install

Open a terminal (macOS/Linux) or PowerShell (Windows) and paste **one** of these:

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
```

Then start a **new** Claude Code session (`claude`) and type `/`. You should see
`prospect-list` and `fact-sheet`.

## Using it

1. Make a folder for the team's research and open Claude Code there:
   ```bash
   mkdir -p ~/resala-sponsorship && cd ~/resala-sponsorship && claude
   ```
2. **Optional:** create `sponsorship-research/past-sponsors.txt`, with one past sponsor per line.
3. Type `/prospect-list` and answer the questions about the event.
4. The Fundraising Head reads `sponsorship-research/<event>/prospects.md` and picks
   the companies worth researching.
5. Type `/fact-sheet` and name those companies.
6. Read the one-pagers in `sponsorship-research/<event>/fact-sheets/`.

**Rules the skills follow, and you should too:**
- Every fact has a link. Click a few before trusting a sheet.
- Claude never saves contact details (names, emails, phones). People add those.
- "Unknowns" means the information wasn't found. Don't fill the gaps with guesses.

## Updating

When the skills improve, run:
```
claude plugin marketplace update resala-auc
claude plugin update sponsorship@resala-auc
```

## Problems

| Problem | Fix |
|---|---|
| `claude: command not found` | Install Claude Code, open a new terminal, and run `claude` once to sign in |
| The skills don't appear after installing | Quit Claude Code completely and start it again |
| Claude can't search the web | Check that your plan is Pro or Max |
| Anything else | Ask the sponsorship team's tech contact |
