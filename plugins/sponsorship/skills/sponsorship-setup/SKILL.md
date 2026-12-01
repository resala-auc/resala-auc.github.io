---
name: sponsorship-setup
description: Connect this laptop's Claude Code to the Resala AUC sponsorship portal, or check that the connection works. Use when the user is setting up the sponsorship plugin, when sponsorship tools are missing, or when a sponsorship tool says the connection is missing, expired or revoked.
---

# Sponsorship setup

Goal: the sponsorship connector works on this laptop, so the other sponsorship
skills can read events and save drafts to the portal.

## Step 1: Check

Call the `whoami` tool of the sponsorship connector.

- **It answers** with an email and role: tell the user they're connected, as who, and
  with what role. Then explain in one line what that role can do:
  - `member`: run the research skills and log updates; a Head approves drafts
  - `head` / `admin`: the same, plus approving drafts in the portal
  - `viewer`: read only; saving drafts will be refused
  Stop here.
- **The tool is missing, or it errors** (missing, expired or revoked connection):
  go to Step 2.

## Step 2: Make and store a connection

Walk the user through this. Keep it short and numbered.

1. Open the portal at https://resala-auc.github.io/sponsorship/ and sign in with
   the Google account the President added to the team. (Not on the team? Ask the
   President to add you on the Team page.)
2. Go to **Connect Claude**, type a name for this laptop, click **Make a connection**,
   and click **Copy**.
3. In Claude Code, type `/plugin configure sponsorship@resala-auc` and paste the
   connection into the **Sponsorship connection** field. The field is masked and the
   value goes to the computer's secure credential store.
4. Quit Claude Code and open it again (the connection is read at start-up), then run
   `/sponsorship-setup` again to check.

**Never ask the user to paste the connection into this chat**, and don't accept it if
they do: anything in the chat is saved in the conversation history. If they paste it
anyway, don't repeat it; tell them to revoke it on the Connect Claude page and make a
new one.

## Troubleshooting

- `/plugin configure` says the plugin isn't found: the plugin isn't installed. Run
  the install line from the portal's Connect Claude page, then try again.
- Still "missing, expired or revoked" after restarting: the connection was revoked, is
  older than 90 days, or the person was removed from the team. Make a new one.
- "switched off for maintenance": the President turned the system off for a while.
  Try later.
