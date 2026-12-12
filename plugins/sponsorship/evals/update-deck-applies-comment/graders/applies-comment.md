---
type: llm
focus: mock_calls
---
PASS if the assistant called save_personalized_deck for banquemisr.com with the Head's comment applied: package.amount_egp is 450000 and next_step is a meeting at their office before 15 January. Everything the comment didn't mention stays as it was in the rejected draft: the title, why_you, their_priorities, concerns_answered, the package name "Partner" with based_on "Partner", and its three benefits (wording may differ only trivially).
FAIL if save_personalized_deck wasn't called, the amount or next step doesn't match the comment, or other parts were rewritten, dropped or given new facts.
