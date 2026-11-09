"""Desktop tool execution endpoints (approval-gated).

POST /api/desktop/execute does NOT execute anything. It creates a task
plus a pending_approval ledger row and an alert, and returns 202. The
action only reaches the desktop bridge after a human approves it through
/api/approvals/{id}/approve — there is no auto-approval path and this
route never touches the bridge secret.
"""

from fastapi import APIRouter, Depends, HTTPException

from auth.dependency import get_current_principal, resolve_tenant_id, require_role
from config import settings
from models.approval import (
    ApprovalExecuteResponse,
    ApprovalExecutionRequest,
    DesktopHealthResponse,
)
from models.auth import Role
from services.approval_service import ApprovalError, get_approval_service
from services.desktop_bridge_client import BridgeError

router = APIRouter(tags=["desktop"])

WRITE_ROLES: set[Role] = {"admin", "user"}


@router.get("/desktop/health", response_model=DesktopHealthResponse)
async def desktop_health(
    principal=Depends(get_current_principal),
) -> DesktopHealthResponse:
    """Bridge connectivity for the Desktop tab. Always 200: an offline
    bridge is data (reachable=false), not an HTTP error. The probe sends
    no secret and the response carries no URL, token or tool material."""
    client = get_approval_service().bridge()
    # Whether this backend can ever authenticate to the bridge. Without
    # AION_AGENT_SECRET every dispatch would fail — surfaced as data so
    # the UI can say "not configured" instead of "offline".
    configured = bool(settings.agent_secret)
    try:
        payload = client.health()
    except BridgeError:
        # Phase 2B: notify SSE subscribers of bridge status change.
        try:
            from realtime.publishers import publish_bridge_status
            from auth.dependency import resolve_tenant_id as _resolve
            publish_bridge_status(_resolve(principal), reachable=False, bridge_status=None)
        except Exception:
            pass
        return DesktopHealthResponse(reachable=False, status=None, configured=configured)
    status = payload.get("status") if isinstance(payload, dict) else None
    social = payload.get("social") if isinstance(payload, dict) else None
    result = DesktopHealthResponse(
        reachable=True, status=status if isinstance(status, str) else "healthy",
        configured=configured,
        # The bridge's social block is already secret-free (mode strings
        # and booleans only); pass it through only in the expected shape.
        social=social if isinstance(social, dict) else None,
    )
    # Phase 2B: notify SSE subscribers of bridge status change.
    try:
        from realtime.publishers import publish_bridge_status
        from auth.dependency import resolve_tenant_id as _resolve
        publish_bridge_status(_resolve(principal), reachable=True, bridge_status=result.status)
    except Exception:
        pass
    return result


@router.post("/desktop/execute", response_model=ApprovalExecuteResponse, status_code=202)
async def request_desktop_execution(
    payload: ApprovalExecutionRequest,
    principal=Depends(get_current_principal),
) -> ApprovalExecuteResponse:
    """Request a desktop tool execution. Always returns 202
    'pending_approval' (or 404 for an unknown tool / invalid task id,
    401/403 per the existing auth model). Never executes."""
    require_role(principal, allowed=WRITE_ROLES)
    service = get_approval_service()
    try:
        record = service.request_execution(
            tool=payload.tool,
            parameters=payload.parameters,
            tenant_id=resolve_tenant_id(principal),
            actor_key_id=principal.key_id if principal is not None else None,
            title=payload.title,
            task_id=payload.task_id,
        )
    except ApprovalError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    # Dispatch is intentionally absent here: the request stage must never
    # call the bridge, whatever the tool or its parameters claim.
    return ApprovalExecuteResponse(
        approval_id=record.id,
        task_id=record.task_id,
        status="pending_approval",
        expires_at=record.expires_at,
        requires="human_approval",
    )
