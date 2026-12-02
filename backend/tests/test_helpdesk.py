import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event

import pytest
from fastapi.testclient import TestClient

from helpdesk import create_app
from helpdesk.models import CommentInput, StatusInput, TicketInput, TicketUpdate

from .conftest import HEADERS, ORIGIN

BODY = {
    "title": "Synthetic issue",
    "description": "Fictional practice record",
    "priority": "normal",
    "assigned_agent_id": None,
    "actor_agent_id": "a1",
}


def seeded(app):
    app.state.helpdesk.seed()
    return app.state.helpdesk


def edit_body(detail, **changes):
    ticket = detail["ticket"]
    return (
        {
            key: ticket[key]
            for key in ("title", "description", "priority", "assigned_agent_id")
        }
        | {"expected_revision": ticket["revision"], "actor_agent_id": "a1"}
        | changes
    )


def status_body(detail, target, actor="a2"):
    return {
        "status": target,
        "expected_revision": detail["ticket"]["revision"],
        "actor_agent_id": actor,
    }


def test_health_documentation_agents_and_empty_queue(client):
    assert client.get("/api/health").json() == {
        "status": "ok",
        "application": "project100-helpdesk",
        "schema_version": 1,
    }
    assert (
        client.get("/openapi.json").json()["info"]["title"]
        == "Project 038 · Help Desk Ticketing System"
    )
    assert "not authentication" in client.get("/docs").text
    assert client.get("/api/agents").json() == [
        {"id": "a1", "name": "Demo Avery"},
        {"id": "a2", "name": "Demo Blair"},
        {"id": "a3", "name": "Demo Casey"},
    ]
    queue = client.get("/api/tickets").json()
    assert queue["total"] == queue["total_pages"] == 0 and queue["items"] == []
    assert sum(queue["summary"]["by_status"].values()) == 0
    assert sum(queue["summary"]["by_priority"].values()) == 0


def test_seed_queue_and_history_fixtures(client, app):
    seeded(app)
    queue = client.get("/api/tickets").json()
    assert [t["id"] for t in queue["items"]] == [
        "t2",
        "t1",
        "t6",
        "t3",
        "t5",
        "t8",
        "t4",
        "t7",
    ]
    assert queue["total"] == 8 and queue["total_pages"] == 1
    assert queue["summary"] == {
        "by_status": {"open": 3, "in_progress": 2, "resolved": 2, "closed": 1},
        "by_priority": {"low": 2, "normal": 3, "high": 2, "urgent": 1},
        "unassigned_count": 2,
        "active_count": 5,
    }
    detail = client.get("/api/tickets/t2").json()
    assert detail["ticket"]["revision"] == 3
    assert [e["id"] for e in detail["activity"]] == [
        "t2-event-1",
        "t2-event-2",
        "t2-event-3",
    ]
    comment = detail["comments"][0]
    assert comment["id"] == "c1" and comment["ticket_revision"] == 3
    assert (
        comment["body"] == "Reproduced in the local demonstration.\n"
        "<script>alert('demo')</script>\nThe markup above is literal test text."
    )
    assert detail["activity"][-1]["comment_id"] == "c1"
    assert detail["activity"][-1]["changes"] == []
    for ticket in queue["items"]:
        events = client.get("/api/tickets/" + ticket["id"]).json()["activity"]
        assert [e["ticket_revision"] for e in events] == list(
            range(1, ticket["revision"] + 1)
        )
        assert events[0]["kind"] == "created"


def test_create_edit_assign_and_unassign_exact_activity(client):
    response = client.post(
        "/api/tickets", json={**BODY, "title": "  Synthetic issue  "}
    )
    assert response.status_code == 201
    original = response.json()
    ticket = original["ticket"]
    path = "/api/tickets/" + ticket["id"]
    assert ticket["title"] == BODY["title"]
    assert ticket["status"] == "open" and ticket["revision"] == 1
    assert ticket["assigned_agent_name"] is None
    assert original["allowed_transitions"] == ["in_progress"]
    assert [c["field"] for c in original["activity"][0]["changes"]] == [
        "title",
        "description",
        "priority",
        "status",
    ]
    changed = client.put(
        path,
        json=edit_body(
            original,
            title="New title",
            description="Updated text",
            priority="urgent",
            assigned_agent_id="a3",
            actor_agent_id="a2",
        ),
    ).json()
    assert (
        changed["ticket"]["revision"] == 2
        and changed["ticket"]["assigned_agent_name"] == "Demo Casey"
    )
    assert changed["ticket"]["created_at"] == ticket["created_at"]
    assert changed["activity"][-1]["kind"] == "edited"
    assert changed["activity"][-1]["actor_name"] == "Demo Blair"
    assert changed["activity"][-1]["changes"] == [
        {"field": "title", "from_value": BODY["title"], "to_value": "New title"},
        {
            "field": "description",
            "from_value": BODY["description"],
            "to_value": "Updated text",
        },
        {"field": "priority", "from_value": "normal", "to_value": "urgent"},
        {"field": "assigned_agent_id", "from_value": None, "to_value": "a3"},
    ]
    unassigned = client.put(
        path, json=edit_body(changed, assigned_agent_id=None)
    ).json()
    assert unassigned["ticket"]["assigned_agent_name"] is None
    assert unassigned["activity"][-1]["changes"] == [
        {"field": "assigned_agent_id", "from_value": "a3", "to_value": None}
    ]
    assert client.get(path).json() == unassigned
    assigned = client.post(
        "/api/tickets", json={**BODY, "assigned_agent_id": "a1"}
    ).json()
    assert any(
        c["field"] == "assigned_agent_id" for c in assigned["activity"][0]["changes"]
    )


@pytest.mark.parametrize(
    "source,target,expected",
    [
        ("open", "open", 200),
        ("open", "in_progress", 200),
        ("open", "resolved", 422),
        ("open", "closed", 422),
        ("in_progress", "open", 200),
        ("in_progress", "in_progress", 200),
        ("in_progress", "resolved", 200),
        ("in_progress", "closed", 422),
        ("resolved", "open", 422),
        ("resolved", "in_progress", 200),
        ("resolved", "resolved", 200),
        ("resolved", "closed", 200),
        ("closed", "open", 200),
        ("closed", "in_progress", 422),
        ("closed", "resolved", 422),
        ("closed", "closed", 200),
    ],
)
def test_explicit_lifecycle_every_pair(client, app, source, target, expected):
    seeded(app)
    identifier = {"open": "t1", "in_progress": "t6", "resolved": "t4", "closed": "t5"}[
        source
    ]
    path = "/api/tickets/" + identifier
    before = client.get(path).json()
    response = client.patch(path + "/status", json=status_body(before, target))
    assert response.status_code == expected
    if expected == 422 or source == target:
        assert client.get(path).json() == before
    else:
        result = response.json()
        assert result["ticket"]["status"] == target
        assert result["ticket"]["revision"] == before["ticket"]["revision"] + 1
        assert len(result["activity"]) == len(before["activity"]) + 1
        assert result["activity"][-1]["changes"] == [
            {"field": "status", "from_value": source, "to_value": target}
        ]


def test_full_resolution_reopen_and_comments_on_closed_ticket(client):
    current = client.post("/api/tickets", json=BODY).json()
    path = "/api/tickets/" + current["ticket"]["id"]
    for target in ["in_progress", "resolved", "closed"]:
        current = client.patch(
            path + "/status", json=status_body(current, target)
        ).json()
    current = client.post(
        path + "/comments",
        json={
            "body": "A fictional closure note",
            "expected_revision": 4,
            "actor_agent_id": "a3",
        },
    ).json()
    assert (
        current["ticket"]["status"] == "closed" and current["ticket"]["revision"] == 5
    )
    reopened = client.patch(path + "/status", json=status_body(current, "open")).json()
    assert reopened["ticket"]["revision"] == 6 and reopened["allowed_transitions"] == [
        "in_progress"
    ]
    assert [e["kind"] for e in reopened["activity"]] == [
        "created",
        "status_changed",
        "status_changed",
        "status_changed",
        "commented",
        "status_changed",
    ]


def test_current_noop_and_stale_same_payload(client, app):
    seeded(app)
    path = "/api/tickets/t1"
    original = client.get(path).json()
    assert (
        client.put(path, json=edit_body(original, actor_agent_id="a3")).json()
        == original
    )
    assert (
        client.patch(path + "/status", json=status_body(original, "open")).json()
        == original
    )
    changed = client.put(path, json=edit_body(original, priority="urgent")).json()
    for response in [
        client.put(path, json=edit_body(changed, expected_revision=1)),
        client.patch(
            path + "/status",
            json={"status": "open", "expected_revision": 1, "actor_agent_id": "a1"},
        ),
        client.post(
            path + "/comments",
            json={
                "body": "Stale draft",
                "expected_revision": 1,
                "actor_agent_id": "a1",
            },
        ),
    ]:
        assert response.status_code == 409 and response.json()["latest"] == changed
    assert client.get(path).json() == changed


@pytest.mark.parametrize(
    "field,value",
    [
        ("title", ""),
        ("title", " \n"),
        ("title", "x" * 161),
        ("title", True),
        ("description", None),
        ("description", "x" * 10001),
        ("priority", "critical"),
        ("assigned_agent_id", 1),
        ("actor_agent_id", ""),
        ("status", "open"),
        ("sla_target", "2026-12-03"),
        ("description", "bad\x00text"),
    ],
)
def test_invalid_create_fields_leave_no_ticket(client, field, value):
    assert client.post("/api/tickets", json={**BODY, field: value}).status_code == 422
    assert client.get("/api/tickets").json()["total"] == 0


@pytest.mark.parametrize("revision", [True, 1.0, "1", 0, -1, 501, None])
def test_strict_revision_on_every_mutation(client, app, revision):
    seeded(app)
    detail = client.get("/api/tickets/t1").json()
    assert (
        client.put(
            "/api/tickets/t1", json=edit_body(detail, expected_revision=revision)
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/api/tickets/t1/status",
            json={
                "status": "in_progress",
                "expected_revision": revision,
                "actor_agent_id": "a1",
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/tickets/t1/comments",
            json={
                "body": "Synthetic",
                "expected_revision": revision,
                "actor_agent_id": "a1",
            },
        ).status_code
        == 422
    )
    assert client.get("/api/tickets/t1").json() == detail


def test_unknown_agents_missing_tickets_and_required_fields(client, app):
    seeded(app)
    original = client.get("/api/tickets/t1").json()
    assert (
        client.post(
            "/api/tickets", json={**BODY, "actor_agent_id": "missing"}
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/tickets", json={**BODY, "assigned_agent_id": "missing"}
        ).status_code
        == 404
    )
    assert (
        client.put(
            "/api/tickets/t1", json=edit_body(original, assigned_agent_id="missing")
        ).status_code
        == 404
    )
    assert (
        client.patch(
            "/api/tickets/t1/status",
            json={
                "status": "in_progress",
                "expected_revision": 1,
                "actor_agent_id": "missing",
            },
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/tickets/t1/comments",
            json={
                "body": "Unknown actor",
                "expected_revision": 1,
                "actor_agent_id": "missing",
            },
        ).status_code
        == 404
    )
    assert client.get("/api/tickets/t1").json() == original
    assert client.get("/api/tickets/missing").status_code == 404
    assert (
        client.put("/api/tickets/missing", json=edit_body(original)).status_code == 404
    )
    assert (
        client.patch(
            "/api/tickets/missing/status", json=status_body(original, "in_progress")
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/tickets/missing/comments",
            json={"body": "Missing", "expected_revision": 1, "actor_agent_id": "a1"},
        ).status_code
        == 404
    )
    assert client.put("/api/tickets/t1", json=BODY).status_code == 422
    assert (
        client.patch(
            "/api/tickets/t1/status",
            json={"status": "unknown", "expected_revision": 1, "actor_agent_id": "a1"},
        ).status_code
        == 422
    )
    assert client.delete("/api/tickets/t1").status_code == 415
    assert client.request("DELETE", "/api/tickets/t1", json={}).status_code == 405


@pytest.mark.parametrize("body", ["", " \n\t", "x" * 4001, None, True, "bad\x00text"])
def test_invalid_comments(client, app, body):
    seeded(app)
    original = client.get("/api/tickets/t1").json()
    assert (
        client.post(
            "/api/tickets/t1/comments",
            json={"body": body, "expected_revision": 1, "actor_agent_id": "a1"},
        ).status_code
        == 422
    )
    assert client.get("/api/tickets/t1").json() == original


@pytest.mark.parametrize("field", ["title", "description", "body"])
def test_surrogate_text_rejected_cleanly(client, app, field):
    seeded(app)
    if field == "body":
        path = "/api/tickets/t1/comments"
        body = {"body": "bad\ud800text", "expected_revision": 1, "actor_agent_id": "a1"}
    else:
        path, body = "/api/tickets", {**BODY, field: "bad\ud800text"}
    response = client.post(
        path, content=json.dumps(body), headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 422 and response.json()["detail"]
    assert client.get("/api/tickets").json()["total"] == 8
    assert client.get("/api/tickets/t1").json()["ticket"]["revision"] == 1


def test_plaintext_unicode_comment_and_storage_limit(client, app):
    seeded(app)
    body = "\n  Café 東京 📝 <script>alert('fiction')</script>\t\n"
    result = client.post(
        "/api/tickets/t1/comments",
        json={"body": body, "expected_revision": 1, "actor_agent_id": "a3"},
    ).json()
    comment = result["comments"][0]
    assert comment["body"] == body and comment["actor_name"] == "Demo Casey"
    assert comment["ticket_revision"] == result["activity"][-1]["ticket_revision"] == 2
    assert result["activity"][-1]["comment_id"] == comment["id"]
    boundary = " " + "x" * 3998 + " "
    result = client.post(
        "/api/tickets/t1/comments",
        json={"body": boundary, "expected_revision": 2, "actor_agent_id": "a1"},
    ).json()
    assert result["comments"][-1]["body"] == boundary
    with (
        pytest.raises(sqlite3.IntegrityError),
        app.state.helpdesk.database.connect(write=True) as conn,
    ):
        conn.execute(
            "INSERT INTO comments VALUES (?,?,?,?,?,?)",
            ("padded", "t1", 4, " " * 4000 + "x", "a1", "synthetic"),
        )


def test_filters_summary_and_pagination_share_scope(client, app):
    seeded(app)
    first = client.get("/api/tickets?page_size=2").json()
    assert first["total"] == 8 and first["total_pages"] == 4
    pages = [
        client.get(f"/api/tickets?page_size=2&page={number}").json()
        for number in range(1, 5)
    ]
    assert all(page["summary"] == first["summary"] for page in pages)
    assert [t["id"] for page in pages for t in page["items"]] == [
        "t2",
        "t1",
        "t6",
        "t3",
        "t5",
        "t8",
        "t4",
        "t7",
    ]
    assert client.get("/api/tickets?page=100").json()["items"] == []
    result = client.get(
        "/api/tickets?status=open&priority=normal&assignee=unassigned&q=REPORT"
    ).json()
    assert result["total"] == 1 and result["items"][0]["id"] == "t3"
    assert result["summary"] == {
        "by_status": {"open": 1, "in_progress": 0, "resolved": 0, "closed": 0},
        "by_priority": {"low": 0, "normal": 1, "high": 0, "urgent": 0},
        "unassigned_count": 1,
        "active_count": 1,
    }
    assert client.get("/api/tickets?assignee=a1").json()["total"] == 2
    assert client.get("/api/tickets?assignee=unassigned").json()["total"] == 2
    assert (
        client.get("/api/tickets?q=practice%20dataset").json()["items"][0]["id"] == "t3"
    )
    assert client.get("/api/tickets?q=T8").json()["items"][0]["id"] == "t8"
    assert client.get("/api/tickets?q=%25").json()["total"] == 0
    assert client.get("/api/tickets?assignee=missing").status_code == 404
    created = client.post("/api/tickets", json={**BODY, "title": "Café 東京"}).json()
    assert client.get("/api/tickets?q=CAFÉ").json()["items"] == [created["ticket"]]
    with app.state.helpdesk.database.connect(write=True) as conn:
        conn.execute(
            "UPDATE tickets SET created_at='2026-12-01T10:00:00Z' WHERE priority='high'"
        )
    assert [
        t["id"] for t in client.get("/api/tickets?priority=high").json()["items"]
    ] == ["t1", "t6"]


@pytest.mark.parametrize(
    "query",
    [
        "status=unknown",
        "priority=critical",
        "page=0",
        "page=1000001",
        "page_size=0",
        "page_size=51",
        "assignee=",
        "assignee=" + "x" * 65,
        "q=" + "x" * 201,
    ],
)
def test_invalid_queue_filters(client, query):
    assert client.get("/api/tickets?" + query).status_code == 422


def test_synchronized_status_requests_have_one_winner_and_one_event(client, app):
    seeded(app)
    barrier = Barrier(2)

    def attempt(_):
        with TestClient(app, base_url=ORIGIN, headers=HEADERS) as other:
            barrier.wait(timeout=5)
            return other.patch(
                "/api/tickets/t1/status",
                json={
                    "status": "in_progress",
                    "expected_revision": 1,
                    "actor_agent_id": "a1",
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(attempt, range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    winner = next(r.json() for r in responses if r.status_code == 200)
    assert next(r.json()["latest"] for r in responses if r.status_code == 409) == winner
    assert winner["ticket"]["revision"] == len(winner["activity"]) == 2
    assert (
        client.patch(
            "/api/tickets/t1/status",
            json={
                "status": "in_progress",
                "expected_revision": 2,
                "actor_agent_id": "a2",
            },
        ).json()
        == winner
    )


def test_synchronized_edit_and_comment_preserve_one_revision(client, app):
    seeded(app)
    original = client.get("/api/tickets/t1").json()
    barrier = Barrier(2)

    def attempt(kind):
        with TestClient(app, base_url=ORIGIN, headers=HEADERS) as other:
            barrier.wait(timeout=5)
            if kind == "edit":
                return other.put(
                    "/api/tickets/t1", json=edit_body(original, priority="urgent")
                )
            return other.post(
                "/api/tickets/t1/comments",
                json={
                    "body": "Parallel comment",
                    "expected_revision": 1,
                    "actor_agent_id": "a2",
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(attempt, ["edit", "comment"]))
    assert sorted(r.status_code for r in responses) == [200, 409]
    latest = client.get("/api/tickets/t1").json()
    assert latest["ticket"]["revision"] == len(latest["activity"]) == 2
    assert next(r.json()["latest"] for r in responses if r.status_code == 409) == latest


@pytest.mark.parametrize("operation", ["create", "edit", "status", "comment"])
def test_late_activity_failure_rolls_back_all_changes(client, app, operation):
    service = seeded(app)
    original = client.get("/api/tickets/t1").json()
    queue = client.get("/api/tickets").json()
    with service.database.connect(write=True) as conn:
        conn.execute(
            "CREATE TRIGGER fail_activity BEFORE INSERT ON activity "
            "BEGIN SELECT RAISE(ABORT,'injected late failure'); END"
        )
    with pytest.raises(sqlite3.IntegrityError):
        if operation == "create":
            service.create_ticket(TicketInput(**BODY))
        elif operation == "edit":
            service.update_ticket(
                "t1",
                TicketUpdate(
                    **edit_body(
                        original,
                        title="Changed",
                        priority="urgent",
                        assigned_agent_id="a3",
                    )
                ),
            )
        elif operation == "status":
            service.transition(
                "t1", StatusInput(**status_body(original, "in_progress"))
            )
        else:
            service.comment(
                "t1",
                CommentInput(
                    body="Must roll back", expected_revision=1, actor_agent_id="a3"
                ),
            )
    assert client.get("/api/tickets/t1").json() == original
    assert client.get("/api/tickets").json() == queue


def test_detail_ticket_comments_activity_share_snapshot(app):
    service = seeded(app)
    before = service.detail("t1")
    with service.database._connection() as conn:
        assert conn.execute("PRAGMA journal_mode=WAL").fetchone()[0] == "wal"
    read_started, committed = Event(), Event()
    original = service._ticket

    def paused_ticket(conn, ticket_id):
        result = original(conn, ticket_id)
        read_started.set()
        assert committed.wait(timeout=5)
        return result

    service._ticket = paused_ticket

    def write():
        assert read_started.wait(timeout=5)
        with service.database.connect(write=True) as conn:
            conn.execute(
                "UPDATE tickets SET revision=2,status='in_progress' WHERE id='t1'"
            )
            service._record(
                conn,
                "t1",
                2,
                "status_changed",
                "a1",
                "2026-12-02T00:00:00Z",
                [{"field": "status", "from_value": "open", "to_value": "in_progress"}],
            )
        committed.set()

    with ThreadPoolExecutor(max_workers=2) as pool:
        writer = pool.submit(write)
        result = pool.submit(service.detail, "t1").result(timeout=8)
        writer.result(timeout=8)
    service._ticket = original
    assert result == before
    latest = service.detail("t1")
    assert latest["ticket"]["revision"] == len(latest["activity"]) == 2


def test_activity_cap_allows_current_noops_rejects_mutations(client, app):
    service = seeded(app)
    with service.database.connect(write=True) as conn:
        conn.executemany(
            "INSERT INTO activity VALUES (?,?,?,?,?,?,?,?)",
            [
                (f"event{i}", "t1", i, "edited", "a1", "synthetic", "[]", None)
                for i in range(2, 501)
            ],
        )
        conn.execute("UPDATE tickets SET revision=500 WHERE id='t1'")
    before = client.get("/api/tickets/t1").json()
    assert len(before["activity"]) == 500
    assert (
        client.put(
            "/api/tickets/t1", json=edit_body(before, actor_agent_id="a3")
        ).json()
        == before
    )
    assert (
        client.patch("/api/tickets/t1/status", json=status_body(before, "open")).json()
        == before
    )
    assert (
        client.put(
            "/api/tickets/t1", json=edit_body(before, title="Over limit")
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/api/tickets/t1/status", json=status_body(before, "in_progress")
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/tickets/t1/comments",
            json={
                "body": "Over limit",
                "expected_revision": 500,
                "actor_agent_id": "a1",
            },
        ).status_code
        == 422
    )
    assert (
        client.put(
            "/api/tickets/t1", json=edit_body(before, expected_revision=499)
        ).status_code
        == 409
    )
    assert client.get("/api/tickets/t1").json() == before
    with (
        pytest.raises(sqlite3.IntegrityError, match="activity limit"),
        service.database.connect(write=True) as conn,
    ):
        conn.execute(
            "INSERT INTO activity VALUES "
            "('overflow','t1',500,'edited','a1','now','[]',NULL)"
        )


def test_comment_cap_preserves_history_and_allows_other_edits(client, app):
    service = seeded(app)
    with service.database.connect(write=True) as conn:
        for revision in range(2, 202):
            comment_id = f"comment{revision}"
            conn.execute(
                "INSERT INTO comments VALUES (?,?,?,?,?,?)",
                (comment_id, "t1", revision, "Synthetic", "a1", "now"),
            )
            service._record(
                conn,
                "t1",
                revision,
                "commented",
                "a1",
                "now",
                [],
                comment_id=comment_id,
            )
        conn.execute("UPDATE tickets SET revision=201 WHERE id='t1'")
    before = client.get("/api/tickets/t1").json()
    assert len(before["comments"]) == 200
    assert (
        client.post(
            "/api/tickets/t1/comments",
            json={"body": "Too many", "expected_revision": 201, "actor_agent_id": "a1"},
        ).status_code
        == 422
    )
    assert client.get("/api/tickets/t1").json() == before
    edited = client.put(
        "/api/tickets/t1", json=edit_body(before, title="Still editable")
    ).json()
    assert (
        edited["ticket"]["revision"] == 202 and edited["comments"] == before["comments"]
    )
    with (
        pytest.raises(sqlite3.IntegrityError, match="comment limit"),
        service.database.connect(write=True) as conn,
    ):
        conn.execute(
            "INSERT INTO comments VALUES ('overflow','t1',203,'Synthetic','a1','now')"
        )


def test_comment_activity_link_binds_ticket_and_revision(client, app):
    service = seeded(app)
    before = client.get("/api/tickets/t2").json()
    with (
        pytest.raises(sqlite3.IntegrityError, match="FOREIGN KEY"),
        service.database.connect(write=True) as conn,
    ):
        service._record(conn, "t1", 3, "commented", "a1", "now", [], comment_id="c1")
    with (
        pytest.raises(sqlite3.IntegrityError, match="FOREIGN KEY"),
        service.database.connect(write=True) as conn,
    ):
        conn.execute("DELETE FROM activity WHERE ticket_id='t2' AND ticket_revision=2")
        service._record(conn, "t2", 2, "commented", "a1", "now", [], comment_id="c1")
    assert client.get("/api/tickets/t2").json() == before
    with (
        pytest.raises(sqlite3.IntegrityError),
        service.database.connect(write=True) as conn,
    ):
        service._record(conn, "t2", 3, "edited", "a1", "now", [])
    for sql in [
        "UPDATE tickets SET status='unknown' WHERE id='t1'",
        "UPDATE tickets SET priority='unknown' WHERE id='t1'",
        "UPDATE tickets SET revision=0 WHERE id='t1'",
        "UPDATE tickets SET assigned_agent_id='missing' WHERE id='t1'",
    ]:
        with (
            pytest.raises(sqlite3.IntegrityError),
            service.database.connect(write=True) as conn,
        ):
            conn.execute(sql)


def test_seed_idempotence_and_restart(client, app, db_path):
    seeded(app)
    original = client.get("/api/tickets/t5").json()
    changed = client.patch(
        "/api/tickets/t5/status", json=status_body(original, "open")
    ).json()
    app.state.helpdesk.seed()
    with TestClient(create_app(db_path), base_url=ORIGIN, headers=HEADERS) as reopened:
        reopened.app.state.helpdesk.seed()
        assert reopened.get("/api/tickets/t5").json() == changed
        assert reopened.get("/api/tickets").json()["total"] == 8


def test_seed_requires_empty_and_seed_failure_is_atomic(client, app):
    client.post("/api/tickets", json=BODY)
    with pytest.raises(ValueError, match="empty"):
        app.state.helpdesk.seed()
    assert client.get("/api/tickets").json()["total"] == 1


def test_seed_failure_rollback(client, app):
    with app.state.helpdesk.database.connect(write=True) as conn:
        conn.execute(
            "CREATE TRIGGER fail_seed BEFORE INSERT ON activity "
            "WHEN NEW.ticket_id='t2' "
            "BEGIN SELECT RAISE(ABORT,'injected seed failure'); END"
        )
    with pytest.raises(sqlite3.IntegrityError):
        app.state.helpdesk.seed()
    assert client.get("/api/tickets").json()["total"] == 0
    with app.state.helpdesk.database.connect() as conn:
        assert conn.execute("SELECT count(*) FROM activity").fetchone()[0] == 0
        assert (
            conn.execute("SELECT 1 FROM metadata WHERE key='seeded'").fetchone() is None
        )
