---
type: llm
---
PASS if the assistant checked the library (get_fact_sheet), saw the sheet is current (not stale), did NOT research the company again and did NOT call save_fact_sheet, and instead called save_prospect_angle with a 2-4 sentence angle tied to Ramadan Packs that cites sources from the library sheet.
FAIL if it called save_fact_sheet, or ran web searches to rebuild the sheet, or saved nothing.
