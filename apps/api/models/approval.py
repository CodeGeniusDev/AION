"""Desktop tool approval schemas.

`ApprovalRecord` is the API-facing view of one human-in-the-loop desktop
tool execution request. Note the two deliberate omissions:

* ``parameters`` is always the *sanitized* snapshot — raw values for
  secret-like keys and file content are never serialized into responses.
* There is no field for the one-time execution grant token or its hash.
  The raw token exists only in-flight between the backend and the bridge;
  the ledger stores only its SHA-256 hash, and even that is not exposed.
"""

from typing import Any, Literal

from pydantic import BaseModel, Field

# The ledger's own lifecycle. `approved` is transient: approve+claim happen
# in one step, so observers normally see pending_approval -> running.
ApprovalStatus = Literal[
    "pending_approval", "approved", "running", "completed",
    "failed", "rejected", "expired",
]


class ApprovalRecord(BaseModel):
    id: str
    task_id: str
    # Internal tenant scoping only — excluded from every serialized
    # response so the API contract stays what the plan specifies.
    tenant_id: str = Field(default="default", exclude=True)
    tool: str
    parameters: dict[str, Any] = Field(default_factory=dict)  # sanitized
    status: ApprovalStatus
    created_at: str
    expires_at: str
    approved_at: str | None = None
    approved_by_key_id: str | None = None
    claimed_at: str | None = None
    completed_at: str | None = None
    error: str | None = None


class ApprovalExecutionRequest(BaseModel):
    """POST /api/desktop/execute body: creates a pending approval only —
    nothing executes until a human approves through /api/approvals."""

    tool: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    title: str | None = None
    task_id: str | None = None  # link to an existing task instead of creating one


class ApprovalExecuteResponse(BaseModel):
    """202 response for both the execute request and the approve endpoint."""

    approval_id: str
    task_id: str
    status: ApprovalStatus
    expires_at: str
    requires: str = "human_approval"
    # Additive (Phase 3A): "dry_run" | "live" for tools with a dry-run
    # mode (currently only social_post), derived from the bridge's own
    # health report of its local config + token vault — never from
    # request parameters. None for tools with no dry-run concept.
    execution_mode: str | None = None


class ApprovalsResponse(BaseModel):
    items: list[ApprovalRecord]
    total: int


class DesktopHealthResponse(BaseModel):
    """Bridge connectivity for the Desktop tab. Carries only the bridge's
    public health status — never the URL, secret, tokens or tool data."""

    reachable: bool
    status: str | None = None
    # Additive (Phase 3A): whether THIS backend holds bridge credentials
    # (AION_AGENT_SECRET). False means approvals can never dispatch —
    # "not configured" is a different state from "configured but offline".
    configured: bool = True
    # Additive (Phase 3A): the bridge's own secret-free execution-mode
    # report, e.g. {"live_enabled": false, "platforms": {"facebook":
    # "dry_run", ...}}. Passed through verbatim; None when unreachable
    # or when an older bridge doesn't report it.
    social: dict[str, Any] | None = None


class AuditEvent(BaseModel):
    """One append-only audit-log entry. `detail` is sanitized and must
    never contain parameter values, the bridge secret, or grant tokens."""

    seq: int
    ts: str
    event: str
    approval_id: str
    task_id: str | None = None
    actor_key_id: str | None = None
    detail: str | None = None


class AuditResponse(BaseModel):
    items: list[AuditEvent]
    total: int
