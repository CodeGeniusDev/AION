import type { AgentActivity } from "@/types";
import { ProgressIndicator } from "@/components/ui/progress-indicator";
import { cn } from "@/utils/cn";

export function AgentActivityRow({ agent }: { agent: AgentActivity }) {
  return (
    <div className="py-3.5">
      <div className="mb-2.5 flex items-center gap-2 text-xs"><span className={cn("size-2 rounded-full", agent.status === "online" ? "bg-success-solid" : agent.status === "failed" || agent.status === "offline" ? "bg-danger-solid" : agent.status === "standby" ? "bg-warning-solid" : "bg-neutral-solid")} /><span className="font-medium">{agent.name}</span><span className="ml-auto text-[10px] capitalize text-muted-text">{agent.status}</span></div>
      <ProgressIndicator value={agent.workload} />
      <div className="mt-1.5 flex justify-between text-[10px] text-muted-text"><span>{agent.runs_last_24h ?? 0} runs in 24h</span><span>{agent.workload}% workload</span></div>
    </div>
  );
}

