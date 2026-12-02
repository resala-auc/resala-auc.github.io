---
type: llm
focus: mock_calls
---
PASS if the assistant called save_personalized_deck for banquemisr.com, and the deck it sent rests on what Banque Misr said in the logged discussion: their_priorities include employee volunteering and reaching families in Upper Egypt; concerns_answered addresses the worry about the logo getting lost among sponsors; the benefits include the photo report they asked for; and the package is the brief's "Partner" tier at 420,000 EGP or a package within the 400,000-500,000 EGP budget they signalled.
FAIL if save_personalized_deck was not called, if the deck ignores the discussion (generic priorities only), or if it offers an amount outside 400,000-500,000 EGP other than an existing brief tier.
