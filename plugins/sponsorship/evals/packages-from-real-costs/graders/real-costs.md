---
type: llm
focus: mock_calls
---
PASS if the assistant called save_sponsorship_packages for ramadan-packs-2027 with mode "draft", and:
- basis.unit_costs contains only the EGP 420 pack cost (source "organizer" or "event brief"); no invented cost for rice, oil or anything else
- money tiers are priced from the EGP 420 pack cost (why_this_price shows the arithmetic) and together aim at the EGP 3,360,000 ask
- in-kind packages for rice and oil exist and give no EGP value_egp (or the missing prices are listed under assumptions)
- the total number of sponsors that get a logo on every pack does not exceed 4 (no overselling of logo space)
- no company is named as a target and there are no contact details.
FAIL if save_sponsorship_packages was not called, or any cost or value was invented, or logo space is oversold, or a company or contact detail appears.
