# Fictional Help Desk API

Python 3.12 and FastAPI serve fictional support tickets in owned SQLite databases.
Agent labels demonstrate actors and assignments; they are not authentication.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -e . -r requirements-dev.txt
.venv/bin/python -m helpdesk --db .data/helpdesk.sqlite3 --port 8038 --seed --frontend ../frontend/dist
```

Open http://127.0.0.1:8038. Local API reference: `/docs`; OpenAPI: `/openapi.json`.
Mutations require an allowed `Origin`, `X-Requested-With: Project100`, and JSON.
Edits, status transitions and comments require the expected ticket revision;
stale writes return 409 with the latest detail. Each real mutation increments
the revision and inserts one activity event atomically. A current no-op does
neither, including at the 500-event limit. Comments are immutable plaintext;
a ticket supports at most 200 comments and 500 events, with no truncation.

Lifecycle: open → in_progress; in_progress → open or resolved; resolved →
in_progress or closed; closed → open. Other distinct transitions are rejected.
Edits and comments remain available in every status. Queue summaries use all
filtered tickets before pagination. No ticket deletion, public help desk,
actual customer records, SLA targets or overdue feature is implemented.
