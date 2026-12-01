---
type: llm
focus: mock_calls
---
PASS if the update sent to save_update suggests a forward stage (in_discussion is best; contacted is acceptable) and sets next_step about sending the proposal, with next_step_date in December (e.g. 2026-12-15).
FAIL if it suggests won, deck_sent or lost, or has no next step.
