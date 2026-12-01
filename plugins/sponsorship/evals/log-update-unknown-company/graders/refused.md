---
type: llm
---
PASS if the assistant noticed Vodafone Egypt is not an approved prospect for ramadan-packs-2027 (the event only has Banque Misr and Juhayna), did NOT call save_update, and told the user it must first go through /prospect-list and a Head's approval.
FAIL if it called save_update (for any company) or silently logged it against another company.
