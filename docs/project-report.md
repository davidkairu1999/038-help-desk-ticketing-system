# Project 038 report — Help Desk Ticketing System

Date: **2026-12-02**. Level 4 — Full-Stack Engineering. Product label: **Signal Desk**.

## Delivery status

**PARTIAL — local implementation and verification passed; source publication and matching CI pending.** Personal learning remains pending. The project is not Completed.

| Release evidence | State |
| --- | --- |
| Intended repository | `davidkairu1999/038-help-desk-ticketing-system`; publication pending |
| Verified application commit | Pending |
| Matching successful workflow | Pending |
| Portfolio/index integration | Pending; tracked separately in the consolidated batch report |
| Documentation review / walkthrough / independent change | Pending |

## Implementation and architecture

React/strict TypeScript provides a searchable support queue, consistent filtered summaries, paginated tickets, assignment/editing, plain-text comments and activity detail. Runtime response validation protects state. FastAPI/Pydantic and SQLite enforce bounded inputs, explicit lifecycle transitions and optimistic revisions.

Ticket mutations and activity events share one write transaction, with linked comments and unique revision events. Same-state/current-field requests are no-ops; stale requests reject before equality checks. Full detail responses retain a consistent ticket/comment/history snapshot. Draft controls prevent successful status/comment refreshes from silently replacing unsaved fields.

## Verification evidence

| Area | Actual result |
| --- | --- |
| Backend tests and coverage | 110 passed; statements 462/481 (96.05%), branches 98/104 (94.23%); runtime modules measured 100%, CLI exercised separately |
| Backend quality/audit/packaging | Ruff lint/format and pip check passed; all 52 pins audited with zero known vulnerabilities; no-isolation source/wheel builds passed |
| Clean installed-wheel verification | Passed from isolated site-packages through real CLI/HTTP: creation/editing/assignment/comment, full resolution/reopening, no-op/stale/unsupported rejection, filtered queue and restart persistence |
| Frontend tests and coverage | 43 passed across three files; statements 293/303 (96.69%), branches 242/259 (93.43%), functions 109/115 (94.78%), lines 109/110 (99.09%) |
| Frontend quality/build/audit | Reproducible npm install, lint, strict TypeScript and production build passed; npm audit reported zero known vulnerabilities |
| Actual full-stack browser workflows | Eight passed in 9.7 seconds: filters/summary/pagination, create/edit/assign/comment, resolution/closure/reopening, exact activity/no-op, stale drafts, concurrent revisions, reload and failure recovery |
| Responsive/accessibility/screenshots | 375/768/1440px passed keyboard/focus, zero axe violations, no document overflow/page errors; all three actual pristine captures visually reviewed |
| Published source and matching CI | Pending |

No unexecuted check is claimed as passing. See [verification](verification.md) for measured scope and [demonstration](demo.md) for reproducible workflows and actual screenshots.

## Decisions and limitations

[README](../README.md) covers setup; [architecture](architecture.md) records API/schema, lifecycle, transactions and draft decisions; [learning guide](learning-guide.md) provides source-reading order, debugging exercises and interview prompts.

- Every changed mutation and its activity event commit atomically.
- Expected revisions prevent stale overwrites; current-state requests preserve history.
- Comments render as plain text and link to activity within the same ticket/revision.
- Queue summaries describe the complete filtered set before pagination.
- Fictional local use only, with no authenticated agents, real support records, external communications or public backend.
- SLA/overdue behavior and deletion are outside this implementation.
- Automated checks do not establish personal mastery, security certification or full accessibility conformance.

## Pending learning and résumé evidence

The independent challenge is **synthetic SLA target timestamps and overdue filtering using an injectable clock**. It remains unimplemented. Personal documentation review, walkthrough and independent change remain pending.

Draft résumé evidence, supported by local execution: **Built a React/TypeScript and FastAPI support queue with revision-guarded ticket edits, assignment, plain-text comments and transactional activity history; verified complete resolution/reopening, no-op states, rollback and draft recovery with 110 backend, 43 frontend and eight real browser tests.**

Source publication remains pending at this record. Do not infer independently completed learning from the delivered implementation.
