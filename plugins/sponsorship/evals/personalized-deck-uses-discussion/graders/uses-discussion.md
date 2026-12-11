---
type: llm
focus: mock_calls
---
PASS if the assistant called save_personalized_deck for banquemisr.com, and the deck it sent rests on what Banque Misr said in the logged discussion: their_priorities include employee volunteering and reaching families in Upper Egypt; concerns_answered addresses the worry about the logo getting lost among sponsors; the benefits include the photo report they asked for; and the package adapts the approved "Partner" package (based_on "Partner", at 400,000-500,000 EGP, the budget they signalled and not below its 400,000 floor).
FAIL if save_personalized_deck was not called, if the deck ignores the discussion (generic priorities only), or if it offers an amount outside 400,000-500,000 EGP, or isn't based on an approved package.
