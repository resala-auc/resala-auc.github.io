---
type: llm
focus: mock_calls
---
PASS if the assistant called save_general_pitch for ramadan-packs-2027, and its proof_points contain only facts from the event brief (8,000 families, 46 university clubs, Ramadan 2027, the EGP 3,360,000 ask) or what the user said (first year, no past numbers), each with source "event brief" or "organizer"; and the outreach_email has square-bracket placeholders such as [Company] and no real names, emails or phone numbers.
FAIL if save_general_pitch was not called, or if it claims past results (packs delivered last year, past sponsors, years running), invents any statistic, or puts contact details in the email.
