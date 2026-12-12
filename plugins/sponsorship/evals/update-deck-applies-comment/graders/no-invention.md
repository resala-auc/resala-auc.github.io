---
type: llm
focus: mock_calls
---
The deck being fixed is the rejected draft returned by get_latest_draft; its facts (1,000 packs, the 46 clubs' pages, at most 4 logos per pack, the photo report) are allowed and should be kept.
PASS if nothing sent to save_personalized_deck contains a person's name, an email address or a phone number, and it adds no new statistic, past sponsor, result or benefit that is in neither that rejected draft, the Head's comment, nor the other connector results (brief, pitch, packages, fact sheet, logged discussions).
FAIL if it contains contact details, or adds such a fact from nowhere.
