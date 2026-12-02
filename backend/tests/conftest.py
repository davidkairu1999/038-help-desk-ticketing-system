import pytest
from fastapi.testclient import TestClient

from helpdesk import create_app

ORIGIN = "http://127.0.0.1:8038"
HEADERS = {"Origin": ORIGIN, "X-Requested-With": "Project100"}


@pytest.fixture
def db_path(tmp_path):
    return tmp_path / "helpdesk.sqlite3"


@pytest.fixture
def app(db_path):
    return create_app(db_path)


@pytest.fixture
def client(app):
    with TestClient(app, base_url=ORIGIN, headers=HEADERS) as connection:
        yield connection


@pytest.fixture
def ticket_data():
    return {
        "title": "Synthetic ticket",
        "description": "Fictional fixture",
        "priority": "normal",
        "assigned_agent_id": None,
        "actor_agent_id": "a1",
    }
