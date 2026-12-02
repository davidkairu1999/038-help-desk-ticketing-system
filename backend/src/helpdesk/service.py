"""Ticket lifecycle, consistent queue reads, and atomic activity persistence."""

import json
from datetime import UTC, datetime
from uuid import uuid4

from .db import MAX_ACTIVITY, MAX_COMMENTS, Database
from .models import CommentInput, StatusInput, TicketInput, TicketUpdate

TRANSITIONS = {
    "open": ["in_progress"],
    "in_progress": ["open", "resolved"],
    "resolved": ["in_progress", "closed"],
    "closed": ["open"],
}
PRIORITIES = {"urgent": 0, "high": 1, "normal": 2, "low": 3}
EDITABLE = ("title", "description", "priority", "assigned_agent_id")
TICKET_SQL = """SELECT t.*,a.name AS assigned_agent_name FROM tickets t
                LEFT JOIN agents a ON a.id=t.assigned_agent_id"""


class MissingResource(Exception):
    pass


class Conflict(Exception):
    def __init__(self, latest):
        self.latest = latest
        super().__init__("Ticket changed in another client; review the latest revision")


def now():
    return datetime.now(UTC).isoformat(timespec="microseconds").replace("+00:00", "Z")


def change(field, before, after):
    return {"field": field, "from_value": before, "to_value": after}


class Helpdesk:
    def __init__(self, database: Database):
        self.database = database

    @staticmethod
    def _agent(conn, agent_id):
        if not conn.execute("SELECT 1 FROM agents WHERE id=?", (agent_id,)).fetchone():
            raise MissingResource("Fictional agent not found")

    @staticmethod
    def _ticket(conn, ticket_id):
        row = conn.execute(TICKET_SQL + " WHERE t.id=?", (ticket_id,)).fetchone()
        if row is None:
            raise MissingResource("Ticket not found")
        return dict(row)

    @staticmethod
    def _detail(conn, ticket):
        comments = [
            dict(row)
            for row in conn.execute(
                "SELECT c.*,a.name AS actor_name FROM comments c JOIN agents a "
                "ON a.id=c.actor_agent_id WHERE c.ticket_id=? "
                "ORDER BY c.ticket_revision ASC,c.id ASC",
                (ticket["id"],),
            )
        ]
        activity = []
        for row in conn.execute(
            "SELECT e.*,a.name AS actor_name FROM activity e JOIN agents a "
            "ON a.id=e.actor_agent_id WHERE e.ticket_id=? "
            "ORDER BY e.ticket_revision ASC,e.id ASC",
            (ticket["id"],),
        ):
            event = dict(row)
            event["changes"] = json.loads(event.pop("changes_json"))
            activity.append(event)
        return {
            "ticket": ticket,
            "comments": comments,
            "activity": activity,
            "allowed_transitions": TRANSITIONS[ticket["status"]],
        }

    def _check_revision(self, conn, ticket, expected):
        if ticket["revision"] != expected:
            raise Conflict(self._detail(conn, ticket))

    @staticmethod
    def _capacity(conn, ticket):
        count = conn.execute(
            "SELECT count(*) FROM activity WHERE ticket_id=?", (ticket["id"],)
        ).fetchone()[0]
        if count >= MAX_ACTIVITY or ticket["revision"] >= MAX_ACTIVITY:
            raise ValueError("A ticket can contain at most 500 activity events")

    @staticmethod
    def _bump(conn, ticket):
        revision, timestamp = ticket["revision"] + 1, now()
        conn.execute(
            "UPDATE tickets SET revision=?,updated_at=? WHERE id=?",
            (revision, timestamp, ticket["id"]),
        )
        return revision, timestamp

    @staticmethod
    def _record(
        conn,
        ticket_id,
        revision,
        kind,
        actor,
        timestamp,
        changes,
        comment_id=None,
        event_id=None,
    ):
        conn.execute(
            "INSERT INTO activity VALUES (?,?,?,?,?,?,?,?)",
            (
                event_id or uuid4().hex,
                ticket_id,
                revision,
                kind,
                actor,
                timestamp,
                json.dumps(changes),
                comment_id,
            ),
        )

    def agents(self):
        with self.database.connect() as conn:
            return [
                dict(row)
                for row in conn.execute("SELECT * FROM agents ORDER BY name,id")
            ]

    def queue(
        self, q="", status=None, priority=None, assignee="all", page=1, page_size=8
    ):
        clauses, values = [], []
        with self.database.connect() as conn:
            if status is not None:
                clauses.append("t.status=?")
                values.append(status)
            if priority is not None:
                clauses.append("t.priority=?")
                values.append(priority)
            if assignee == "unassigned":
                clauses.append("t.assigned_agent_id IS NULL")
            elif assignee != "all":
                self._agent(conn, assignee)
                clauses.append("t.assigned_agent_id=?")
                values.append(assignee)
            sql = TICKET_SQL + (" WHERE " + " AND ".join(clauses) if clauses else "")
            query = q.strip().casefold()
            rows = [
                dict(row)
                for row in conn.execute(sql, values)
                if any(
                    query in row[key].casefold()
                    for key in ("id", "title", "description")
                )
            ]
            rows.sort(
                key=lambda row: (
                    PRIORITIES[row["priority"]],
                    row["created_at"],
                    row["id"],
                )
            )
            summary = {
                "by_status": {
                    state: sum(row["status"] == state for row in rows)
                    for state in TRANSITIONS
                },
                "by_priority": {
                    level: sum(row["priority"] == level for row in rows)
                    for level in ("low", "normal", "high", "urgent")
                },
                "unassigned_count": sum(
                    row["assigned_agent_id"] is None for row in rows
                ),
                "active_count": sum(
                    row["status"] in {"open", "in_progress"} for row in rows
                ),
            }
            start = (page - 1) * page_size
            return {
                "items": rows[start : start + page_size],
                "total": len(rows),
                "page": page,
                "page_size": page_size,
                "total_pages": (len(rows) + page_size - 1) // page_size,
                "summary": summary,
            }

    def detail(self, ticket_id):
        with self.database.connect() as conn:
            return self._detail(conn, self._ticket(conn, ticket_id))

    def create_ticket(self, data: TicketInput):
        with self.database.connect(write=True) as conn:
            self._agent(conn, data.actor_agent_id)
            if data.assigned_agent_id is not None:
                self._agent(conn, data.assigned_agent_id)
            identifier, timestamp = uuid4().hex, now()
            conn.execute(
                "INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    identifier,
                    data.title,
                    data.description,
                    data.priority,
                    data.assigned_agent_id,
                    "open",
                    1,
                    timestamp,
                    timestamp,
                ),
            )
            changes = [
                change(field, None, getattr(data, field))
                for field in EDITABLE
                if field != "assigned_agent_id" or data.assigned_agent_id is not None
            ]
            changes.append(change("status", None, "open"))
            self._record(
                conn, identifier, 1, "created", data.actor_agent_id, timestamp, changes
            )
            return self._detail(conn, self._ticket(conn, identifier))

    def update_ticket(self, ticket_id, data: TicketUpdate):
        with self.database.connect(write=True) as conn:
            self._agent(conn, data.actor_agent_id)
            if data.assigned_agent_id is not None:
                self._agent(conn, data.assigned_agent_id)
            ticket = self._ticket(conn, ticket_id)
            self._check_revision(conn, ticket, data.expected_revision)
            changes = [
                change(field, ticket[field], getattr(data, field))
                for field in EDITABLE
                if ticket[field] != getattr(data, field)
            ]
            if not changes:
                return self._detail(conn, ticket)
            self._capacity(conn, ticket)
            conn.execute(
                "UPDATE tickets SET title=?,description=?,priority=?,"
                "assigned_agent_id=? WHERE id=?",
                (
                    data.title,
                    data.description,
                    data.priority,
                    data.assigned_agent_id,
                    ticket_id,
                ),
            )
            revision, timestamp = self._bump(conn, ticket)
            self._record(
                conn,
                ticket_id,
                revision,
                "edited",
                data.actor_agent_id,
                timestamp,
                changes,
            )
            return self._detail(conn, self._ticket(conn, ticket_id))

    def transition(self, ticket_id, data: StatusInput):
        with self.database.connect(write=True) as conn:
            self._agent(conn, data.actor_agent_id)
            ticket = self._ticket(conn, ticket_id)
            self._check_revision(conn, ticket, data.expected_revision)
            if data.status == ticket["status"]:
                return self._detail(conn, ticket)
            if data.status not in TRANSITIONS[ticket["status"]]:
                raise ValueError("Unsupported ticket status transition")
            self._capacity(conn, ticket)
            conn.execute(
                "UPDATE tickets SET status=? WHERE id=?", (data.status, ticket_id)
            )
            revision, timestamp = self._bump(conn, ticket)
            self._record(
                conn,
                ticket_id,
                revision,
                "status_changed",
                data.actor_agent_id,
                timestamp,
                [change("status", ticket["status"], data.status)],
            )
            return self._detail(conn, self._ticket(conn, ticket_id))

    def comment(self, ticket_id, data: CommentInput):
        with self.database.connect(write=True) as conn:
            self._agent(conn, data.actor_agent_id)
            ticket = self._ticket(conn, ticket_id)
            self._check_revision(conn, ticket, data.expected_revision)
            self._capacity(conn, ticket)
            if (
                conn.execute(
                    "SELECT count(*) FROM comments WHERE ticket_id=?", (ticket_id,)
                ).fetchone()[0]
                >= MAX_COMMENTS
            ):
                raise ValueError("A ticket can contain at most 200 comments")
            revision, timestamp = self._bump(conn, ticket)
            identifier = uuid4().hex
            conn.execute(
                "INSERT INTO comments VALUES (?,?,?,?,?,?)",
                (
                    identifier,
                    ticket_id,
                    revision,
                    data.body,
                    data.actor_agent_id,
                    timestamp,
                ),
            )
            self._record(
                conn,
                ticket_id,
                revision,
                "commented",
                data.actor_agent_id,
                timestamp,
                [],
                comment_id=identifier,
            )
            return self._detail(conn, self._ticket(conn, ticket_id))

    def seed(self):
        with self.database.connect(write=True) as conn:
            if conn.execute("SELECT 1 FROM metadata WHERE key='seeded'").fetchone():
                return
            if conn.execute("SELECT count(*) FROM tickets").fetchone()[0]:
                raise ValueError("Seeding requires an empty ticket database")
            fixtures = [
                (
                    "t1",
                    "Sample printer queue stalled",
                    "Fictional office printer queue remains paused after a local "
                    "test job.",
                    "high",
                    "a1",
                    "open",
                ),
                (
                    "t2",
                    "Demo sign-in screen loops",
                    "Sample account returns to the demo sign-in screen after "
                    "selecting Continue.",
                    "urgent",
                    "a2",
                    "in_progress",
                ),
                (
                    "t3",
                    "Fictional report export is blank",
                    "The synthetic monthly report downloads an empty preview in "
                    "the practice dataset.",
                    "normal",
                    None,
                    "open",
                ),
                (
                    "t4",
                    "Sandbox notification preference",
                    "A mock notification preference needed an adjustment in the "
                    "local sandbox.",
                    "low",
                    "a3",
                    "resolved",
                ),
                (
                    "t5",
                    "Mock device setup request",
                    "Practice device setup was verified using the fictional "
                    "onboarding checklist.",
                    "normal",
                    "a1",
                    "closed",
                ),
                (
                    "t6",
                    "Practice attachment preview",
                    "A sample attachment preview shows a placeholder instead of "
                    "the mock document.",
                    "high",
                    None,
                    "in_progress",
                ),
                (
                    "t7",
                    "Demo account display label",
                    "Update the display label in a fictional demonstration account.",
                    "low",
                    "a3",
                    "open",
                ),
                (
                    "t8",
                    "Synthetic workspace invite",
                    "A practice workspace invitation needed a corrected "
                    "destination label.",
                    "normal",
                    "a2",
                    "resolved",
                ),
            ]
            lifecycle = ["open", "in_progress", "resolved", "closed"]
            for hour, (
                identifier,
                title,
                description,
                priority,
                assignee,
                status,
            ) in enumerate(fixtures, start=8):
                stages = lifecycle[: lifecycle.index(status) + 1]
                revision = len(stages) + (identifier == "t2")
                created = f"2026-12-01T{hour:02}:00:00Z"
                updated = f"2026-12-01T{hour:02}:{(revision - 1) * 5:02}:00Z"
                conn.execute(
                    "INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?,?)",
                    (
                        identifier,
                        title,
                        description,
                        priority,
                        assignee,
                        status,
                        revision,
                        created,
                        updated,
                    ),
                )
                fields = {
                    "title": title,
                    "description": description,
                    "priority": priority,
                    "assigned_agent_id": assignee,
                }
                for index, stage in enumerate(stages, start=1):
                    actor = (assignee or "a1") if index == 1 else (assignee or "a2")
                    changes = (
                        [
                            change(field, None, value)
                            for field, value in fields.items()
                            if value is not None
                        ]
                        if index == 1
                        else []
                    )
                    changes.append(
                        change(
                            "status", None if index == 1 else stages[index - 2], stage
                        )
                    )
                    self._record(
                        conn,
                        identifier,
                        index,
                        "created" if index == 1 else "status_changed",
                        actor,
                        f"2026-12-01T{hour:02}:{(index - 1) * 5:02}:00Z",
                        changes,
                        event_id=f"{identifier}-event-{index}",
                    )
                if identifier == "t2":
                    body = (
                        "Reproduced in the local demonstration.\n"
                        "<script>alert('demo')</script>\n"
                        "The markup above is literal test text."
                    )
                    conn.execute(
                        "INSERT INTO comments VALUES (?,?,?,?,?,?)",
                        ("c1", identifier, 3, body, "a2", updated),
                    )
                    self._record(
                        conn,
                        identifier,
                        3,
                        "commented",
                        "a2",
                        updated,
                        [],
                        comment_id="c1",
                        event_id="t2-event-3",
                    )
            conn.execute("INSERT INTO metadata VALUES ('seeded','1')")
