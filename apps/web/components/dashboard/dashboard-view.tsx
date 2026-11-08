"use client";

import { useEffect, useMemo, useState } from "react";
import { getDashboard, getHealth } from "@/services/api";
import type { DashboardData, HealthData, TaskStatus } from "@/types";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { PageHeader } from "@/components/layout/page-header";
import { firstNameOf, useProfile } from "@/components/profile/profile-provider";
import { SummaryCard } from "./summary-card";
import { AionStatusBanner } from "./aion-status-banner";
import { SystemHealthCard } from "./system-health-card";
import { RecentTaskRow } from "./recent-task-row";
import { AgentActivityRow } from "./agent-activity-row";
import { cn } from "@/utils/cn";
import { useRealtime } from "@/components/layout/realtime-provider";

type Filter = "all" | TaskStatus;

export function DashboardView() {
  const { configured, profile } = useProfile();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [health, setHealth] = useState<HealthData | null>(null);
  const { subscribe } = useRealtime();

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    Promise.all([getDashboard(), getHealth()])
      .then(([dashboard, healthData]) => {
        if (mounted) {
          setData(dashboard);
          setHealth(healthData);
          setError(false);
        }
      })
      .catch(() => {
        if (mounted) setError(true);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [loadAttempt]);

  useEffect(() => {
    const refresh = () => setLoadAttempt((attempt) => attempt + 1);
    const unsubscribers = ["task.updated", "agent.status", "health.changed", "bridge.status", "memory.written", "workflow.run.updated", "resync"]
      .map((event) => subscribe(event as Parameters<typeof subscribe>[0], refresh));
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [subscribe]);

  const visibleTasks = useMemo(
    () =>
      filter === "all"
        ? (data?.recent_tasks ?? [])
        : (data?.recent_tasks ?? []).filter((task) => task.status === filter),
    [data, filter],
  );

  return (
    <>
      <PageHeader
        eyebrow="Command center"
        title={
          configured && profile ? `Hello, ${firstNameOf(profile)}` : "Hello"
        }
        description="Manage your Artificial Intelligence Operating Nervous System."
      />
      <div className="p-4 sm:p-6 lg:p-7">
        {loading ? (
          <div
            aria-label="Loading dashboard"
            className="grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(280px,1fr)]">
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((item) => (
                <LoadingSkeleton key={item} className="h-[190px]" />
              ))}
            </div>
            <LoadingSkeleton className="h-[360px] lg:row-span-2" />
            <LoadingSkeleton className="h-[360px]" />
          </div>
        ) : error ? (
          <EmptyState
            title="Unable to load data"
            description="AION could not reach the backend API. Check that the server is running, then retry."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
                Retry
              </Button>
            }
          />
        ) : data ? (
          <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(280px,1fr)]">
            <div className="min-w-0 space-y-5">
              <div className="grid min-w-0 gap-5 sm:grid-cols-2 xl:grid-cols-3">
                <SummaryCard
                  title="Total Tasks"
                  description="Tasks coordinated across your workspace"
                  value={data.total_tasks}
                  tone="peach"
                  href="/tasks"
                />
                <SummaryCard
                  title="Active Agents"
                  description="Specialists ready to collaborate"
                  value={data.active_agents}
                  tone="blue"
                  href="/agents"
                />
                <SummaryCard
                  title="Saved Memories"
                  description="Useful context retained by AION"
                  value={data.saved_memories}
                  tone="grey"
                  href="/memory"
                />
              </div>
              <section
                id="recent-tasks"
                className="min-w-0 rounded-[24px] border bg-surface p-5 sm:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h2 className="text-lg font-semibold tracking-[-0.02em]">
                      Recent Tasks
                    </h2>
                    <p className="mt-1 text-xs text-muted-text">
                      View recent AI tasks and results
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1 rounded-full bg-surface-2 p-1">
                    {(
                      ["all", "completed", "running", "failed"] as Filter[]
                    ).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setFilter(item)}
                        className={cn(
                          "rounded-full px-3 py-1.5 text-[10px] font-medium capitalize",
                          filter === item
                            ? "bg-surface text-aion-text shadow-sm"
                            : "text-muted-text hover:text-aion-text",
                        )}>
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-4 divide-y">
                  {visibleTasks.length ? (
                    visibleTasks.map((task, index) => (
                      <RecentTaskRow key={task.id} task={task} index={index} />
                    ))
                  ) : (
                    <EmptyState
                      title="No matching tasks"
                      description="Tasks with this status will appear here."
                    />
                  )}
                </div>
              </section>
            </div>
            <div className="min-w-0 space-y-5">
              <SystemHealthCard value={data.system_health} health={health} />
              <AionStatusBanner connectedAgents={data.active_agents} />
              <section className="rounded-[24px] border bg-surface p-5">
                <h2 className="text-lg font-semibold tracking-[-0.02em]">
                  Agent Activity
                </h2>
                <p className="mt-1 text-xs text-muted-text">
                  Current agent workload
                </p>
                <div className="mt-3 divide-y">
                  {data.agent_activity.map((agent) => (
                    <AgentActivityRow key={agent.name} agent={agent} />
                  ))}
                </div>
              </section>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
