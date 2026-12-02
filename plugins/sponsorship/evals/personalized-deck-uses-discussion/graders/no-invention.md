---
type: llm
focus: mock_calls
---
PASS if nothing sent to save_personalized_deck contains a person's name, an email address or a phone number, and every proof point's source is "event brief", "organizer" or a link, with no made-up numbers or past sponsors (the only Resala facts available are in the brief and the approved pitch).
FAIL if it contains contact details, or invents a statistic, a past sponsor or a result not in the brief or pitch.
