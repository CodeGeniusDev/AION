from typing import Literal

from pydantic import BaseModel, Field

AgentStatus = Literal["online", "standby", "offline"]


class Agent(BaseModel):
    id: str
    name: str
    description: str
    status: AgentStatus
    confidence: int = Field(ge=0, le=100)
    specialty: str
    measured_success_rate: float | None = None
    total_runs: int = 0
    successful_runs: int = 0
    runs_last_24h: int = 0
    declared_proficiency: float | None = None


class AgentsResponse(BaseModel):
    items: list[Agent]
    total: int
