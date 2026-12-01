# Phase 0: Test the sponsorship skills before building the system

**Goal:** find out if Claude can write sponsor fact sheets that are useful and true,
before building the portal and database. **The build goes ahead only if at least 4 of 5
fact sheets pass the Fundraising Head's grading.**

It takes about one day, spread over a week.

## 1. Time the current way first (baseline)

Do this for the next event, **before** using the skills, with the Fundraising Head.
Research sponsors the way the team does today, with a timer running.

| Item | Value |
|---|---|
| Event | |
| Date | |
| Start time / end time | |
| Total minutes | |
| Companies considered | |
| Companies shortlisted | |
| Minutes per company (total / considered) | |
| Sources actually used (Google, LinkedIn, past decks, WhatsApp, asking people) | |
| What we wished we'd known before the first call | |

Save the filled table as `sponsorship-research/<event-slug>/baseline.md`.

## 2. Install the skills (once, on your laptop)

You need Claude Code and a Claude Pro or Max plan (for web search).

```bash
cd ~/Desktop/Resala/resala-auc        # the repo folder
claude
```

Then, inside Claude Code:

```
/plugin marketplace add ./
/plugin install sponsorship@resala-auc
```

Restart Claude Code. Check that `/prospect-list` and `/fact-sheet` show up when you type `/`.

Research files are saved in `sponsorship-research/`. That folder is ignored by git,
so nothing is committed or published.

## 3. Run the skills

1. **Optional:** create `sponsorship-research/past-sponsors.txt`, with one past sponsor per line.
2. Run `/prospect-list` and answer the brief questions for the event.
3. The Head reads `sponsorship-research/<event-slug>/prospects.md` and picks
   **5 companies**, including at least 2 past sponsors if there are any.
4. Run `/fact-sheet` on those 5: "fact sheets for the 5 companies the Head picked: ...".
5. Note how long steps 2 and 4 took (Claude's time plus yours).

## 4. Grade (the Fundraising Head)

For each fact sheet, open `sponsorship-research/<event-slug>/fact-sheets/<domain>.md`.
**Pick 3 facts at random and click their links.**

| Company | Useful before a first call? (Y/N) | Random facts checked: supported by the link? (x/3) | Anything false or invented? (Y/N) | Angle quality (1-5) | Minutes spent fixing | PASS? |
|---|---|---|---|---|---|---|
| | | /3 | | | | |
| | | /3 | | | | |
| | | /3 | | | | |
| | | /3 | | | | |
| | | /3 | | | | |

**A sheet passes when:** it's useful (Y), all 3 checked facts are supported (3/3), and
nothing is invented (N).

For each sheet that passes, the Head sets `"verified_at"` to today's date in
`sponsorship-research/library/<domain>.json`. Future events then reuse it.

Save the filled table as `sponsorship-research/<event-slug>/grading.md`.

## 5. Decide

| Result | Next step |
|---|---|
| **4-5 of 5 pass** | Phase 1: build the system (portal, database, connector). Bring baseline.md and grading.md. |
| **2-3 pass** | Improve the skill instructions using what failed, then re-run on 5 new companies. |
| **0-1 pass** | Stop. The data isn't good enough for this approach. Rethink before building anything. |

Also compare: the minutes from the baseline vs. the skills plus the Head's fixing time.
That's the time saving the system is promising.
