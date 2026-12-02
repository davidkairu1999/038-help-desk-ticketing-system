# Learning guide

Personal documentation review, walkthrough and independent practice remain pending. Passing implementation checks do not establish learner mastery or a Completed milestone.

## Read in order

1. `backend/src/helpdesk/models.py`: bounded text, priorities, statuses, actor and expected-revision contracts.
2. `backend/src/helpdesk/db.py`: relationships, event uniqueness and comment linkage.
3. `backend/src/helpdesk/service.py`: queue filters, lifecycle rules, no-op behavior and atomic activity.
4. `backend/src/helpdesk/app.py`: route contracts, conflicts and local request boundaries.
5. `frontend/src/api.ts` and ticket detail state: runtime validation, permitted actions and draft recovery.
6. Backend rollback/race cases and `frontend/e2e/helpdesk.spec.ts`: distinguish isolated invariants from actual browser resolution workflows.

## Predict and debug

- Resolve an open ticket directly. Predict the response and compare the unchanged detail/history.
- Move open→in_progress→resolved→closed→open. Trace every revision and status event.
- Repeat the current status with the current revision, then with an old revision. Explain the different outcomes.
- Edit priority and assignee together. Inspect the single event's changed-field ordering.
- Append a script-looking comment. Verify its literal display and linked comment activity.
- Fail the activity insert after updating a ticket or adding a comment. Verify no partial writes survive.
- Race two clients using one expected revision. Explain why only one mutation may commit.
- Filter a paginated queue and compare summary counts with the complete filtered set rather than the visible page.
- Keep a comment draft while a stale ticket edit rejects. Reload fields explicitly and verify the comment draft survives.

## Interview prompts

- Why must activity persistence share the ticket mutation transaction?
- Why does an unchanged-state request need a revision check?
- How do database constraints complement API validation for comment linkage?
- How should a UI distinguish a failed save from successful status refresh?
- Why are list and summary reads required to share one consistent snapshot?
- Why are fictional agent labels not authentication or authorization?
- What do real concurrent requests and rollback injection prove beyond a happy-path browser test?

## Reserved independent challenge — unimplemented

Add **synthetic SLA target timestamps and overdue-ticket filtering using an injectable clock**. Define which statuses pause or end the timer, exact boundary behavior and how reopening affects targets. Persist target data, expose API/frontend controls and write deterministic tests with a controlled clock. Keep all tickets fictional and do not deliver reminders or messages.

SLA/overdue behavior is absent from the delivered implementation. Do not mark this exercise or personal learning flags complete until the learner independently implements and explains it.
