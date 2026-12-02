"""Strict API contracts with bounded plaintext and fictional actor identifiers."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .db import MAX_ACTIVITY

Status = Literal["open", "in_progress", "resolved", "closed"]
Priority = Literal["low", "normal", "high", "urgent"]
Identifier = Annotated[str, Field(min_length=1, max_length=64)]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    @field_validator("*", mode="before")
    @classmethod
    def valid_text(cls, value):
        if isinstance(value, str):
            if "\x00" in value:
                raise ValueError("Text cannot contain NUL characters")
            try:
                value.encode("utf-8")
            except UnicodeEncodeError as exc:
                raise ValueError("Text must contain valid Unicode characters") from exc
        return value


class TicketFields(Model):
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(max_length=10000)
    priority: Priority
    assigned_agent_id: Identifier | None

    @field_validator("title", mode="before")
    @classmethod
    def trim_title(cls, value):
        return value.strip() if isinstance(value, str) else value


class Actor(Model):
    actor_agent_id: Identifier


class ExpectedRevision(Actor):
    expected_revision: int = Field(strict=True, ge=1, le=MAX_ACTIVITY)


class TicketInput(TicketFields, Actor):
    pass


class TicketUpdate(TicketFields, ExpectedRevision):
    pass


class StatusInput(ExpectedRevision):
    status: Status


class CommentInput(ExpectedRevision):
    body: str = Field(min_length=1, max_length=4000)

    @field_validator("body")
    @classmethod
    def not_blank(cls, value):
        if not value.strip():
            raise ValueError("Comment must contain non-whitespace text")
        return value


class Agent(Model):
    id: str
    name: str


class Ticket(TicketFields):
    id: str
    assigned_agent_name: str | None
    status: Status
    revision: int
    created_at: str
    updated_at: str


class Comment(Model):
    id: str
    ticket_id: str
    ticket_revision: int
    body: str
    actor_agent_id: str
    actor_name: str
    created_at: str


class Change(Model):
    field: Literal["title", "description", "priority", "assigned_agent_id", "status"]
    from_value: str | None
    to_value: str | None


class Activity(Model):
    id: str
    ticket_id: str
    ticket_revision: int
    kind: Literal["created", "edited", "status_changed", "commented"]
    actor_agent_id: str
    actor_name: str
    created_at: str
    changes: list[Change]
    comment_id: str | None


class Detail(Model):
    ticket: Ticket
    comments: list[Comment]
    activity: list[Activity]
    allowed_transitions: list[Status]


class StatusCounts(Model):
    open: int
    in_progress: int
    resolved: int
    closed: int


class PriorityCounts(Model):
    low: int
    normal: int
    high: int
    urgent: int


class Summary(Model):
    by_status: StatusCounts
    by_priority: PriorityCounts
    unassigned_count: int
    active_count: int


class Queue(Model):
    items: list[Ticket]
    total: int
    page: int
    page_size: int
    total_pages: int
    summary: Summary


class Health(Model):
    status: Literal["ok"]
    application: Literal["project100-helpdesk"]
    schema_version: Literal[1]
