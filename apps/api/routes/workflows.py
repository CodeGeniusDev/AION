"""Workflow endpoints — real, persisted workflow entities.

GET /api/workflows keeps the exact historical response shape (id, name,
description, agents[], runs, state) so the frontend contract is unchanged;
the data is now genuine SQLite rows with real run counters and state
derived from actual execution. POST creates workflows (model-safe agents
only) and POST /{id}/run executes them through the existing WorkflowRunner
in manual mode.
"""

from fastapi import APIRouter, HTTPException

from memory.workflow_store import get_default_workflow_store
from models.workflows import (
    Workflow,
    WorkflowCreateRequest,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowRunHistory,
    WorkflowTemplate,
    WorkflowUpdateRequest,
    WorkflowsResponse,
)
from services.workflows_service import (
    create_workflow,
    duplicate_workflow,
    get_workflow,
    get_workflows,
    list_run_history,
    run_workflow,
    update_workflow,
    WORKFLOW_TEMPLATES,
)

router = APIRouter(tags=["workflows"])


@router.get("/workflows/templates", response_model=list[WorkflowTemplate])
async def workflow_templates() -> list[WorkflowTemplate]:
    """Return optional templates; they are not persisted until selected."""
    return WORKFLOW_TEMPLATES


@router.get("/workflows", response_model=WorkflowsResponse)
async def workflows() -> WorkflowsResponse:
    return get_workflows(get_default_workflow_store())


@router.get("/workflows/{workflow_id}", response_model=Workflow)
async def workflow(workflow_id: str) -> Workflow:
    return get_workflow(get_default_workflow_store(), workflow_id)


@router.post("/workflows", response_model=Workflow, status_code=201)
async def create_workflow_route(payload: WorkflowCreateRequest) -> Workflow:
    try:
        return create_workflow(get_default_workflow_store(), payload)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to create workflow: {exc}") from exc


@router.patch("/workflows/{workflow_id}", response_model=Workflow)
async def update_workflow_route(workflow_id: str, payload: WorkflowUpdateRequest) -> Workflow:
    return update_workflow(get_default_workflow_store(), workflow_id, payload)


@router.post("/workflows/{workflow_id}/duplicate", response_model=Workflow, status_code=201)
async def duplicate_workflow_route(workflow_id: str) -> Workflow:
    return duplicate_workflow(get_default_workflow_store(), workflow_id)


@router.delete("/workflows/{workflow_id}", status_code=204)
async def delete_workflow_route(workflow_id: str) -> None:
    if not get_default_workflow_store().delete(workflow_id):
        raise HTTPException(status_code=404, detail="Workflow not found")


@router.get("/workflows/{workflow_id}/runs", response_model=list[WorkflowRunHistory])
async def workflow_runs(workflow_id: str) -> list[WorkflowRunHistory]:
    return list_run_history(get_default_workflow_store(), workflow_id)


@router.post("/workflows/{workflow_id}/run", response_model=WorkflowRunResponse)
async def run_workflow_route(workflow_id: str, payload: WorkflowRunRequest) -> WorkflowRunResponse:
    # Lazy import mirrors routes/tasks.py: the shared runner singleton lives
    # with the chat route, and importing it here avoids an import cycle.
    from routes.chat import workflow_runner

    store = get_default_workflow_store()
    record, run = await run_workflow(store, workflow_runner, workflow_id, payload.input)
    return WorkflowRunResponse(workflow=record, run=run)
