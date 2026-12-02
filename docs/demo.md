# Local demonstration

Signal Desk uses a real local FastAPI API and SQLite database for fictional support tickets. Actor labels demonstrate actions; they are not authenticated identities.

## Start and inspect

Follow the [README installation](../README.md#install-and-run), then run:

```sh
backend/.venv/bin/python -m helpdesk --db .data/helpdesk.sqlite --frontend frontend/dist --port 8038 --seed
```

Open `http://127.0.0.1:8038`. A fresh seed contains eight tickets and three fictional agents. The queue starts with three open, two in-progress, two resolved and one closed ticket: five active, two unassigned. Priorities are one urgent, two high, three normal and two low. The seeded sign-in ticket includes a script-looking comment rendered as literal text.

## Reproducible walkthrough

1. Search/filter by status, priority and assignee. Compare summary totals to the whole filtered set and inspect pagination.
2. Create a fictional ticket, edit its priority and assignment and inspect the recorded activity.
3. Move open→in_progress, add a plain-text comment, resolve, close and reopen to open.
4. Submit the current status again and verify no new revision/event is created.
5. Try an unsupported transition through the API and verify the ticket/history remain unchanged.
6. Open two clients at one revision. Save one, preserve the other's stale field/comment drafts after rejection, then explicitly reload and retry.
7. Interrupt a save or load, retain drafts and retry. Reload after successful operations to inspect persisted detail/history.

Eight real browser tests passed; see [verification](verification.md) for measured scope. The published application and matching CI passed; the [release checkpoint](release.md) records the immutable source revision. Synthetic SLA timestamps and overdue filtering remain unimplemented independent practice.

## Screenshots

The functioning production frontend connected to the real backend was captured before mutation workflows. The views show all eight seeded tickets, counts 3 open / 2 in progress / 2 resolved / 1 closed, five active and two unassigned. All three passed visual review. Tables scroll within their region at narrower widths; visible ticket titles also open details directly.

| Viewport width | Actual full-page capture |
| --- | --- |
| 375 px | [Mobile, 375 × 2993](screenshots/helpdesk-375.png) |
| 768 px | [Tablet, 768 × 2218](screenshots/helpdesk-768.png) |
| 1440 px | [Desktop, 1440 × 2021](screenshots/helpdesk-1440.png) |

![Signal Desk desktop support queue](screenshots/helpdesk-1440.png)

## Limits

The app remains local and fictional. There are no real customer/school records, authentication, external messages, public help-desk deployment, SLA/overdue behavior or deletion endpoints. Use only demonstration content.
