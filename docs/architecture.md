# Architecture and decisions

## Runtime and model

React/strict TypeScript and FastAPI share `http://127.0.0.1:8038`. A typed API client validates response shapes and relationships before updating UI state. The application factory supplies an owned SQLite database to parameterized services. Vite development uses loopback 5038 with an API proxy. There are no cross-repository runtime dependencies.

| Record | Responsibility |
| --- | --- |
| Metadata | Owner/schema version and one-time seed marker |
| Agents | Fixed fictional actor/assignee labels |
| Tickets | Stable ID, title, description, priority, optional assignee, status, revision and UTC timestamps |
| Comments | Ticket/revision linkage, literal body, actor and timestamp |
| Activity | One event per successful ticket revision, actor, kind, changed fields and optional comment linkage |

Activity and comments order by ticket revision ascending, then ID. The queue sorts urgent before high/normal/low, then creation time and ID ascending. Foreign keys and uniqueness constraints bind relationships; a comment event cannot point to another ticket's comment. Owned database handling rejects unrelated existing databases and unsafe paths. Connections close on success or failure.

## HTTP contract

All table routes use `/api`. Health is `/api/health`; generated API references are `/openapi.json` and locally served `/docs`.

| Method and route | Behavior |
| --- | --- |
| GET /agents | List three fictional agents |
| GET /tickets | Search/filter/page queue and return summary for the full filtered set |
| POST /tickets | Create open ticket at revision 1 with initial activity |
| GET /tickets/{id} | Ticket, comments, activity and allowed next statuses |
| PUT /tickets/{id} | Guarded edit of title/description/priority/assignee |
| PATCH /tickets/{id}/status | Guarded lifecycle transition or unchanged-state no-op |
| POST /tickets/{id}/comments | Guarded plain-text append and activity event |

Creation accepts title (1–160), description (up to 10,000), priority, nullable assigned agent and acting demo agent. Titles trim and reject blanks; comments require nonblank content up to 4,000 characters. Text rejects NUL/invalid Unicode surrogate characters. Updates add a strict expected revision from 1 through 500, matching the event cap. Comment/status requests also include the acting demo agent. Unknown agents reject.

Queue query fields are literal case-insensitive search (`q`, up to 200), status, priority and assignee (`all`, `unassigned` or agent ID), page and page size (default 8, maximum 50). Search covers ticket ID/title/description. Summary status/priority counts, unassigned count and active count use the same filtered snapshot as the list, before pagination. Active means open or in_progress.

## Transactions, revisions and history

Each mutation runs under `BEGIN IMMEDIATE`: load ticket, compare expected revision, validate requested operation, update ticket, append any comment and write its activity event. Failure anywhere rolls back the entire mutation. Creation likewise writes the ticket and initial event atomically. Each successful changed operation increments revision once and records exactly one event.

The revision guard precedes no-op detection. Identical current fields/status preserve revision, timestamp and history; a stale identical request still rejects with 409 and latest detail. Distinct unsupported transitions reject with 422. Allowed transitions are open→in_progress; in_progress→open/resolved; resolved→in_progress/closed; closed→open.

Created events record initial fields from null. Edited events include only changed fields in fixed order; status events include only status. Comment events have an empty field-change list and a linked comment ID. The local dataset caps each ticket at 200 comments and 500 activity events, rejecting additions before mutation; no-op requests do not add an event.

## Frontend draft safety

Ticket fields, selected status and comment text have separate state. Pending ticket edits must be saved or explicitly discarded before status/comment submission can refresh full detail. Conflicts retain drafts and offer an explicit latest-detail reload; comment text is kept when ticket field edits are discarded. Controls disable conflicting actions while a request is pending. Plain text renders through React text nodes and form controls, never interpreted HTML.

## Local boundaries and trade-offs

Host/Origin checks and a required mutation header protect the same-origin loopback workflow; unrestricted CORS is absent. Fictional actors identify demonstration actions, not authenticated people. There are no real records, external communications or public backend.

The supported lifecycle is deliberately small and explicit. Append-only activity supports inspection without claiming an immutable external audit service. Full detail and bounded in-memory filtering fit a small local educational dataset. Synthetic SLA clocks/overdue filters and deletion are outside this implementation. Automated checks do not establish personal mastery or security certification.
