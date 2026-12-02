# Verification record

Date: **2026-12-02**. **Implemented — local verification and source release PASS.** The published application commit has a matching successful CI run. All agents, tickets and comments are fictional; tests use isolated local databases.

| Check | Actual result |
| --- | --- |
| Backend tests and measured coverage | 110 pytest tests passed; statements 462/481 (96.05%); branches 98/104 (94.23%) |
| Backend lint/format/consistency/audit | Ruff lint/format passed for 14 files; pip check passed; all 52 pinned packages audited with zero known vulnerabilities |
| Source/wheel builds and clean installed-wheel verification | No-isolation builds passed; fresh installed-wheel CLI/HTTP checks passed for create/edit/assignment/comment, full resolution/reopening, no-op/stale/unsupported handling, filtered queue and restart persistence |
| Frontend tests | 43 Vitest tests passed across three files in 2.24 seconds |
| Frontend coverage | Statements 293/303 (96.69%); branches 242/259 (93.43%); functions 109/115 (94.78%); lines 109/110 (99.09%) |
| Frontend install/lint/typecheck/build/audit | npm ci installed 207 packages and audited 208; ESLint, strict TypeScript, production build and npm audit passed with zero known vulnerabilities |
| Actual full-stack browser workflows | Eight Playwright tests passed in 9.7 seconds against the production frontend and real API/SQLite |
| Three-width keyboard/axe/overflow checks | 375/768/1440px passed: zero axe violations, no document overflow or page errors; keyboard skip-link/dialog focus/Escape verified |
| Actual screenshots and visual review | All three pristine captures visually reviewed; readable cards/filters/queue, intact controls, no overlap; narrower tables scroll within their region |

The [README](../README.md#verify) provides reproducible commands. Backend coverage includes the `helpdesk` package and CLI. The CLI’s 19 statements and six branches were not executed in the unit suite; app/database/models/service modules reached 100% in the measured scope. Separate installed-wheel checks do not alter those unit-coverage counts. Raw local reports are `backend/coverage.json` and `.qa/backend-audit.json`; CI records the audit at `backend/audit.json`.

Backend tests inject late activity-write failures into create/edit/status/comment paths and verify complete rollback. Direct constraint tests reject a padded 4,001-character comment and comment-event links crossing either ticket or revision. Synchronized concurrency and consistent read-snapshot tests passed. Fresh installed-wheel verification imports outside the source tree and exercises the real CLI/HTTP server, including process restart.

Independent implementation review examined models/schema/services, revision guards, event/comment linkage and frontend response/draft state. Ticket writes, revision bumps and activity inserts share transactions. Current no-op checks precede capacity checks, after revision comparison. Queue/summary derive from the same filtered snapshot before pagination. UI field guards and separate comment state preserve drafts across refresh/conflict; explicit reload replaces stale fields. This is an implementation review, not a security certification.

Frontend V8 coverage is configured in `frontend/vite.config.ts`. Sixteen API tests use fixtures generated from the isolated real seeded API to validate ticket/history/comment/revision/assignment/queue relationships and typed request/error behavior. Eighteen component and nine App cases cover forms, drafts, lifecycle controls, conflict recovery, native dialog behavior and visible title actions with controlled responses. These are separate from the real HTTP/SQLite browser suite.

## Browser execution

Playwright owns a disposable SQLite database and serves the production frontend through the actual FastAPI backend on loopback port 8038. Pristine screenshots precede mutation cases. The passing suite compares all four visible status counts plus active/unassigned counts to the actual API, including page two where summaries still describe the full filtered set. It verifies search, combined status/priority/assignee filters, empty results and stable queue order.

The full browser workflow creates a ticket as Demo Blair, edits title/priority/assignment, transitions to in_progress, appends a literal script-looking comment, resolves, closes and reopens. API responses prove seven consecutive revisions with the expected created/edited/status/comment events and the exact linked comment. Repeating the current status returns identical detail, including timestamp/history. Reload preserves the saved record.

Conflict tests preserve field/comment drafts after 409, keep editing through a stacked close confirmation, compare the latest ticket and explicitly reload fields while retaining the comment. Additional real requests verify unsupported transitions and invalid assignments leave full detail unchanged, and concurrent revision contenders produce one 200 and one 409 with one new event. Separate backend tests inject late activity failures to establish rollback beyond these rejected-request browser cases. Failed queue/save requests recover through retry without erasing drafts. Successful operations use actual HTTP and SQLite; deliberate interception simulates request failure.

Each viewport case opens the real seeded ticket through its visible title action, verifies revision 3 and the literal comment, and closes it before capture. This makes the core detail action reachable without scrolling to the far-right table column. The final run used Node 24.22.3 and production assets `index-GptyNdPQ.js` / `index-C_sMuoV2.css`. The [actual screenshots](demo.md#screenshots) show pristine fixtures before mutation workflows. All three were visually reviewed; mobile/tablet tables intentionally scroll within a bounded region. Graceful server shutdown left zero owned browser temporary directories.

## Evidence boundaries

Coverage measures executed code, not correctness. Dependency audits concern known advisories at run time. Automated accessibility checks cover configured cases and do not establish complete conformance. There is no public backend, authenticated actor identity, real support integration or security certification.

| Release evidence | State |
| --- | --- |
| Public repository and ownership | [davidkairu1999/038-help-desk-ticketing-system](https://github.com/davidkairu1999/038-help-desk-ticketing-system), verified public owner and `main` |
| Verified application commit | [`ff123d4710b6fe77fc22eecff15a2fb816841efe`](https://github.com/davidkairu1999/038-help-desk-ticketing-system/commit/ff123d4710b6fe77fc22eecff15a2fb816841efe); all 53 remote file blobs matched local source/screenshots, with a clean synchronized tree |
| Matching successful CI | [Full-stack verification — run 46974346832](https://github.com/davidkairu1999/038-help-desk-ticketing-system/actions/runs/46974346832) |
| Portfolio/index integration | At this application-release checkpoint: pending; tracked separately in the consolidated batch report |

Independent inspection of the completed run and job `143797509943` confirmed successful steps and actual log output: 110 pytest tests in 3.78 seconds, 43 Vitest tests in 2.54 seconds and eight Playwright tests in 11.4 seconds. Logs confirm clean audits, package builds, an installed import outside the source tree and installed-wheel HTTP/restart verification. Frontend CI coverage percentages match the local measurements above. CI checked 15 Python files including the root safeguard script; the local backend check covered 14 files. The 2.24-second frontend and 9.7-second browser timings above describe separate local runs.

CI used Python 3.12.16 and Node 24.22.3; local checks used Python 3.12.14 and Node 24.22.3. The requested pinned HTTPX TestClient stack emits a Starlette deprecation warning recommending httpx2; tests pass and migration remains a maintenance limitation. The run uploaded verification artifact `15657431504`. See [release evidence](release.md) for the verified application revision and subsequent documentation checkpoint distinction.

Personal review, walkthrough and independent SLA/overdue practice remain pending.
