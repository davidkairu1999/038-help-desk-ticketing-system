# Signal Desk — Help Desk Ticketing System

Project 038 of Project 100, Level 4 — Full-Stack Engineering. A React/TypeScript and FastAPI local support queue with SQLite persistence, fictional agent assignment, controlled status transitions, plain-text comments and atomic activity history.

**Implemented — local verification and source release PASS.** The published application passed 110 backend tests, 43 frontend tests and eight real full-stack browser tests in matching CI. See the [verified release checkpoint](docs/release.md). Personal documentation review, walkthrough and independent practice remain pending.

## Install and run

Use Python 3.12 and Node 24.22.3 (`.nvmrc`). Dependencies remain in project-local environments.

```sh
python3.12 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
backend/.venv/bin/python -m pip install --no-build-isolation -e backend
cd frontend
npm ci
npm run build
cd ..
backend/.venv/bin/python -m helpdesk --db .data/helpdesk.sqlite --frontend frontend/dist --port 8038 --seed
```

Open `http://127.0.0.1:8038`. The frontend and API share that loopback origin. The seed creates three fictional agents and eight tickets once; later edits, comments and transitions persist on restart. For frontend development, keep the backend running and run `npm run dev` inside `frontend`; Vite binds loopback port 5038 and proxies `/api`.

## Features and lifecycle

Search and filter tickets by status, priority and assignee; page the queue while viewing summaries for the entire filtered result. Create/edit tickets, assign fictional agents, append literal-text comments and inspect revision-ordered activity.

| Current status | Allowed distinct next status |
| --- | --- |
| open | in_progress |
| in_progress | open, resolved |
| resolved | in_progress, closed |
| closed | open |

All updates, comments and transitions require the expected ticket revision. A stale write rejects with 409. An identical field update or current-status request is a no-op; it creates no event and leaves revision/timestamp unchanged. Successful mutations and their activity event share one write transaction. Unsupported distinct transitions reject without changing data.

Drafts remain visible after failures or conflicts. Explicit reload can replace stale ticket fields; comment text is kept separately. Fictional actor and assignee labels are not authenticated identities. Use only synthetic tickets: no actual customer/school records, external messages, public deployment or real support-system integration.

Synthetic SLA target timestamps and overdue filtering are deliberately unimplemented independent practice. There is no ticket/comment deletion endpoint.

## Verify

```sh
cd backend
.venv/bin/ruff check --config pyproject.toml . ../scripts
.venv/bin/ruff format --config pyproject.toml --check . ../scripts
.venv/bin/pytest --cov=helpdesk --cov-branch --cov-report=term-missing --cov-report=json
.venv/bin/python -m pip check
.venv/bin/pip-audit --disable-pip --no-deps -r requirements-dev.txt
.venv/bin/python -m build --no-isolation
cd ..
backend/.venv/bin/python scripts/verify_wheel.py
cd frontend
npm ci
npm run lint
npm run typecheck
npm test
npm run build
PLAYWRIGHT_BROWSERS_PATH=../.qa/browsers npx playwright install chromium
npm run test:e2e
npm audit
```

Playwright owns an isolated real backend/database at port 8038; leave that port free. Pristine screenshots precede ticket mutation workflows. CI installs Chromium's required system dependencies. Installed-wheel verification uses a fresh environment and actual HTTP.

See [architecture](docs/architecture.md), [verification](docs/verification.md), [demonstration](docs/demo.md), [learning guide](docs/learning-guide.md) and [project report](docs/project-report.md). Generated local API references are `/docs` and `/openapi.json`.
