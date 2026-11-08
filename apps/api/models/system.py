from typing import Literal

from pydantic import BaseModel


class RootResponse(BaseModel):
    message: str


class HealthComponent(BaseModel):
    status: Literal["ok", "degraded", "error", "not_configured", "unavailable"]
    detail: str


class HealthResponse(BaseModel):
    status: Literal["healthy", "degraded", "unhealthy"]
    service: str
    version: str
    model_name: str = ""
    gemini: HealthComponent
    memory: HealthComponent
    agents: HealthComponent
    desktop_bridge: HealthComponent | None = None
    approval_ledger: HealthComponent | None = None

