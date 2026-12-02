"""Connection ownership, schema validation, and transactional SQLite access."""

import os
import sqlite3
import stat
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path

APPLICATION_ID = 0x50313038
SCHEMA_VERSION = 1
OWNER = "project100-helpdesk"
MAX_ACTIVITY = 500
MAX_COMMENTS = 200
AGENTS = [("a1", "Demo Avery"), ("a2", "Demo Blair"), ("a3", "Demo Casey")]
SCHEMA = [
    "CREATE TABLE metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL)",
    "CREATE TABLE agents (id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE)",
    """CREATE TABLE tickets (id TEXT PRIMARY KEY,
        title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 160),
        description TEXT NOT NULL CHECK(length(description)<=10000),
        priority TEXT NOT NULL CHECK(priority IN ('low','normal','high','urgent')),
        assigned_agent_id TEXT REFERENCES agents(id),
        status TEXT NOT NULL CHECK(status IN
            ('open','in_progress','resolved','closed')),
        revision INTEGER NOT NULL CHECK(typeof(revision)='integer'
            AND revision BETWEEN 1 AND 500),
        created_at TEXT NOT NULL,updated_at TEXT NOT NULL)""",
    """CREATE TABLE comments (id TEXT PRIMARY KEY,
        ticket_id TEXT NOT NULL REFERENCES tickets(id),
        ticket_revision INTEGER NOT NULL CHECK(typeof(ticket_revision)='integer'
            AND ticket_revision BETWEEN 1 AND 500),
        body TEXT NOT NULL CHECK(length(trim(body))>=1 AND length(body)<=4000),
        actor_agent_id TEXT NOT NULL REFERENCES agents(id),created_at TEXT NOT NULL,
        UNIQUE(ticket_id,id),UNIQUE(ticket_id,ticket_revision),
        UNIQUE(ticket_id,ticket_revision,id))""",
    """CREATE TABLE activity (id TEXT PRIMARY KEY,
        ticket_id TEXT NOT NULL REFERENCES tickets(id),
        ticket_revision INTEGER NOT NULL CHECK(typeof(ticket_revision)='integer'
            AND ticket_revision BETWEEN 1 AND 500),
        kind TEXT NOT NULL CHECK(kind IN
            ('created','edited','status_changed','commented')),
        actor_agent_id TEXT NOT NULL REFERENCES agents(id),created_at TEXT NOT NULL,
        changes_json TEXT NOT NULL CHECK(json_valid(changes_json)),comment_id TEXT,
        UNIQUE(ticket_id,ticket_revision),
        FOREIGN KEY(ticket_id,ticket_revision,comment_id)
            REFERENCES comments(ticket_id,ticket_revision,id),
        CHECK((kind='commented' AND comment_id IS NOT NULL)
           OR (kind!='commented' AND comment_id IS NULL)))""",
    "CREATE INDEX tickets_queue ON tickets(priority,created_at,id)",
    """CREATE TRIGGER comment_limit BEFORE INSERT ON comments
        WHEN (SELECT count(*) FROM comments WHERE ticket_id=NEW.ticket_id)>=200
        BEGIN SELECT RAISE(ABORT,'Ticket comment limit reached'); END""",
    """CREATE TRIGGER activity_limit BEFORE INSERT ON activity
        WHEN (SELECT count(*) FROM activity WHERE ticket_id=NEW.ticket_id)>=500
        BEGIN SELECT RAISE(ABORT,'Ticket activity limit reached'); END""",
]


class DatabaseError(ValueError):
    """An unsafe path, foreign database, or unsupported schema was rejected."""


def safe_path(path: Path) -> Path:
    path = path.absolute()
    if path.suffix not in {".db", ".sqlite", ".sqlite3"}:
        raise DatabaseError("Database path must end in .db, .sqlite, or .sqlite3")
    for part in [path, *path.parents]:
        if part.is_symlink():
            raise DatabaseError("Database path cannot contain symbolic links")
    if path.exists():
        info = path.stat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise DatabaseError("Database must be a regular file with one link")
    for ending in ["-wal", "-shm", "-journal"]:
        sidecar = path.with_name(path.name + ending)
        if sidecar.is_symlink() or (
            sidecar.exists() and (not sidecar.is_file() or sidecar.stat().st_nlink != 1)
        ):
            raise DatabaseError("Unsafe database sidecar rejected")
    return path


class Database:
    def __init__(self, path: Path):
        self.path = safe_path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if self.path.exists():
            self._validate_existing()
        else:
            for ending in ["-wal", "-shm", "-journal"]:
                if self.path.with_name(self.path.name + ending).exists():
                    raise DatabaseError("Orphaned database sidecar rejected")
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
            with self._connection() as conn:
                conn.execute("BEGIN IMMEDIATE")
                for statement in SCHEMA:
                    conn.execute(statement)
                conn.execute(f"PRAGMA application_id={APPLICATION_ID}")
                conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
                conn.execute("INSERT INTO metadata VALUES (?, ?)", ("owner", OWNER))
                conn.executemany("INSERT INTO agents VALUES (?,?)", AGENTS)
                conn.commit()
        info = self.path.stat()
        self.identity = (info.st_dev, info.st_ino)

    def _validate_existing(self) -> None:
        try:
            with closing(
                sqlite3.connect(self.path.as_uri() + "?mode=ro&immutable=1", uri=True)
            ) as conn:
                app_id = conn.execute("PRAGMA application_id").fetchone()[0]
                version = conn.execute("PRAGMA user_version").fetchone()[0]
                if app_id != APPLICATION_ID or version != SCHEMA_VERSION:
                    raise DatabaseError("Existing database is unrelated or unsupported")
                owner = conn.execute(
                    "SELECT value FROM metadata WHERE key=?", ("owner",)
                ).fetchone()
                if owner != (OWNER,):
                    raise DatabaseError("Database ownership marker does not match")
                expected = {"metadata", "agents", "tickets", "comments", "activity"}
                actual = {
                    row[0]
                    for row in conn.execute(
                        "SELECT name FROM sqlite_master WHERE type='table'"
                    )
                }
                if actual != expected:
                    raise DatabaseError(
                        "Database schema does not match the application"
                    )
                required = {
                    "agents": "id,name",
                    "tickets": (
                        "id,title,description,priority,assigned_agent_id,"
                        "status,revision,created_at,updated_at"
                    ),
                    "comments": (
                        "id,ticket_id,ticket_revision,body,actor_agent_id,created_at"
                    ),
                    "activity": (
                        "id,ticket_id,ticket_revision,kind,actor_agent_id,"
                        "created_at,changes_json,comment_id"
                    ),
                }
                for table, columns in required.items():
                    conn.execute(f"SELECT {columns} FROM {table} LIMIT 0")
        except sqlite3.DatabaseError as exc:
            raise DatabaseError("Existing file is not a valid owned database") from exc

    @contextmanager
    def _connection(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(
            self.path.as_uri() + "?mode=rw", uri=True, timeout=10, isolation_level=None
        )
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys=ON")
            yield conn
        finally:
            conn.close()

    @contextmanager
    def connect(self, *, write: bool = False) -> Iterator[sqlite3.Connection]:
        safe_path(self.path)
        info = self.path.stat()
        if (info.st_dev, info.st_ino) != self.identity:
            raise DatabaseError("Database file was replaced; restart after inspection")
        with self._connection() as conn:
            conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            try:
                yield conn
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
