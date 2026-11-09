"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, ShieldAlert, WifiOff, X } from "lucide-react";
import {
  approveAction,
  getDesktopHealth,
  getPendingApprovals,
  rejectAction,
} from "@/services/api";
import type { ApprovalRecord, DesktopHealth } from "@/types";
import {
  approvalActionLabel,
  bridgeMode,
  decisionErrorText,
  formatRemaining,
  remainingSeconds,
  socialExecutionMode,
  type BridgeMode,
} from "@/lib/approval-ui";
import { DESKTOP_BRIDGE_START_CMD } from "@/lib/desktop";
import { Button } from "@/components/ui/button";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/utils/cn";
import { useRealtime } from "@/components/layout/realtime-provider";

/** Poll cadence for the pending-approval queue (ms). */
const POLL_INTERVAL_MS = 5_000;
/** Slower cadence for the bridge health probe — each probe also emits a
 * bridge.status SSE event server-side, so it stays modest. */
const HEALTH_POLL_MS = 10_000;

/** Per-approval in-flight decision state: idle → pending → done/error. */
type DecisionState = "idle" | "pending" | "approved" | "rejected" | "error";

/** Compact, sanitized parameter preview. The API only ever returns
 * redacted values for secret-like keys and file content — this renders
 * exactly that, nothing more. */
function parameterSummary(parameters: Record<string, unknown>): string {
  return Object.entries(parameters)
    .map(([key, value]) => {
      if (value && typeof value === "object" && "redacted" in value)
        return `${key}: [redacted]`;
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return `${key}: ${text.length > 64 ? `${text.slice(0, 64)}…` : text}`;
    })
    .join(" · ");
}

const BRIDGE_REASON: Record<Exclude<BridgeMode, "online" | "unknown">, string> = {
  offline: "The desktop bridge is offline. Start it, then approve — nothing runs until it is reachable.",
  not_configured:
    "The desktop bridge is not configured on this server (AION_AGENT_SECRET is missing), so approvals cannot dispatch.",
};

function BridgeChip({ mode }: { mode: BridgeMode }) {
  if (mode === "online" || mode === "unknown") return null;
  const offline = mode === "offline";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
        offline
          ? "bg-amber-100 text-amber-700"
          : "bg-muted text-muted-text",
      )}>
      <WifiOff className="size-3" />
      {offline ? "Bridge offline" : "Bridge not configured"}
    </span>
  );
}

function StartBridgeDisclosure() {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(DESKTOP_BRIDGE_START_CMD);
      setCopied("done");
    } catch {
      // Clipboard can be denied (permissions, non-secure context) —
      // surface that honestly instead of pretending it copied.
      setCopied("failed");
    }
  };
  return (
    <details className="mt-3 rounded-[14px] border bg-surface/60 px-4 py-3 text-xs">
      <summary className="cursor-pointer font-semibold text-muted-text">
        How to start the bridge
      </summary>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="break-all rounded bg-muted px-2 py-1 font-mono text-[11px]">
          {DESKTOP_BRIDGE_START_CMD}
        </code>
        <Button size="sm" variant="outline" onClick={() => void copy()}>
          <Copy className="mr-1.5 size-3.5" />
          {copied === "done" ? "Copied" : "Copy"}
        </Button>
        {copied === "failed" && (
          <span className="text-[11px] text-amber-700">
            Copy failed — select the command and copy it manually.
          </span>
        )}
      </div>
    </details>
  );
}

export function ApprovalQueue({ fallback = null }: { fallback?: ReactNode }) {
  const { state: realtimeState, subscribe } = useRealtime();
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, DecisionState>>({});
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>(
    {},
  );
  const [modes, setModes] = useState<Record<string, string>>({});
  const [health, setHealth] = useState<DesktopHealth | null>(null);
  // Fresher-than-health reachability from bridge.status SSE events.
  // Cleared whenever a real health probe lands (health is authoritative).
  const [sseReachable, setSseReachable] = useState<boolean | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const mountedRef = useRef(true);
  // Monotonic counter bumped on every bridge.status SSE event. A health
  // probe only supersedes SSE state that predates the request — a slow
  // in-flight probe must never resurrect a stale "offline" over a newer
  // "bridge is back" event.
  const sseSeqRef = useRef(0);

  const loadHealth = useCallback(async () => {
    const issuedSeq = sseSeqRef.current;
    try {
      const result = await getDesktopHealth();
      if (!mountedRef.current) return;
      setHealth(result);
      // Authoritative probe supersedes SSE guesses — unless an SSE event
      // arrived while this request was in flight, in which case the event
      // is the fresher signal and stays in charge until the next probe.
      if (sseSeqRef.current === issuedSeq) setSseReachable(null);
    } catch {
      // Health probe failure is not fatal: keep the last known state and
      // let the approval fetch error path speak for itself.
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await getPendingApprovals();
      setApprovals(response.items);
      setFetchError(false);
    } catch {
      setFetchError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial health probe + poll while the tab is visible; pause when
  // hidden (no background churn).
  useEffect(() => {
    mountedRef.current = true;
    let mounted = true;
    const poll = () => {
      if (mounted && document.visibilityState === "visible") void refresh();
    };
    void loadHealth();
    poll();
    const timer = realtimeState === "live" ? undefined : window.setInterval(poll, POLL_INTERVAL_MS);
    const unsubscribers = [
      subscribe("approval.created", poll),
      subscribe("approval.updated", poll),
      subscribe("resync", poll),
    ];
    window.addEventListener("visibilitychange", poll);
    return () => {
      mounted = false;
      mountedRef.current = false;
      if (timer) window.clearInterval(timer);
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      window.removeEventListener("visibilitychange", poll);
    };
  }, [refresh, loadHealth, realtimeState, subscribe]);

  // Bridge health has its own slower cadence, independent of the SSE
  // connection state: it is the authoritative probe that reconciles any
  // fresher bridge.status event and refreshes the social dry-run/live
  // report. Runs while the tab is visible.
  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "visible") void loadHealth();
    };
    const timer = window.setInterval(poll, HEALTH_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [loadHealth]);

  // Live bridge transitions: the chip and Approve state update the
  // moment the backend reports the bridge up or down — no reload. The
  // next health probe (≤ HEALTH_POLL_MS) confirms or corrects this.
  useEffect(() => {
    return subscribe("bridge.status", (event) => {
      const reachable = event.data?.reachable;
      if (typeof reachable !== "boolean") return;
      sseSeqRef.current += 1;
      setSseReachable(reachable);
      if (reachable) {
        // Bridge is back: refresh the queue and clear stale offline
        // errors without stealing focus.
        void refresh();
        setDecisionErrors((current) => {
          const next = { ...current };
          for (const [id, text] of Object.entries(next)) {
            if (/bridge is offline/i.test(text)) delete next[id];
          }
          return next;
        });
      }
    });
  }, [subscribe, refresh]);

  // 1 s cadence only for the expiry countdown labels.
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const mode = bridgeMode(health, sseReachable);
  const approveBlocked = mode === "offline" || mode === "not_configured";

  const decide = useCallback(
    async (approvalId: string, action: "approve" | "reject") => {
      setDecisions((current) => ({ ...current, [approvalId]: "pending" }));
      setDecisionErrors((current) => ({ ...current, [approvalId]: "" }));
      try {
        if (action === "approve") {
          const response = await approveAction(approvalId);
          setDecisions((current) => ({ ...current, [approvalId]: "approved" }));
          if (response.execution_mode) {
            setModes((current) => ({
              ...current,
              [approvalId]: response.execution_mode as string,
            }));
          }
        } else {
          await rejectAction(approvalId);
          setDecisions((current) => ({ ...current, [approvalId]: "rejected" }));
        }
        // Keep the settled card until the next poll confirms the ledger;
        // it is the honest "result after approve" surface.
      } catch (error) {
        setDecisions((current) => ({ ...current, [approvalId]: "error" }));
        setDecisionErrors((current) => ({
          ...current,
          [approvalId]:
            error instanceof Error ? error.message : "Decision failed",
        }));
      }
    },
    [],
  );

  const visible = approvals;
  void nowTick; // countdown re-render driver; labels read remainingSeconds() at render time

  if (loading) {
    return (
      <section
        aria-label="Loading pending approvals"
        className="mb-5 rounded-[24px] border bg-surface p-5">
        <LoadingSkeleton className="h-6 w-56" />
        <LoadingSkeleton className="mt-4 h-16" />
      </section>
    );
  }

  if (fetchError) {
    return (
      <section className="mb-5 rounded-[24px] border bg-surface p-5">
        <div className="flex items-center gap-2 text-xs text-muted-text">
          <ShieldAlert className="size-4 text-amber-500" />
          The approval queue is unreachable right now. Pending desktop actions
          stay blocked until it responds.
        </div>
      </section>
    );
  }

  if (visible.length === 0) return <>{fallback}</>;

  const showBridgeHelp = mode !== "online";

  return (
    <section
      aria-label="Pending desktop tool approvals"
      className="mb-5 rounded-[24px] border border-amber-200 bg-amber-50/40 p-5">
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-4 text-amber-600" />
        <h2 className="text-sm font-semibold">Pending desktop approvals</h2>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
          {visible.length}
        </span>
        {showBridgeHelp && <BridgeChip mode={mode} />}
      </div>
      <p className="mt-1 text-xs text-muted-text">
        Nothing runs on your desktop until you approve it here. Each approval
        executes exactly once and expires on its deadline.
      </p>
      {showBridgeHelp && (
        <p className="mt-2 text-[11px] text-muted-text">
          {mode === "offline"
            ? "The desktop bridge is offline — approve is paused until it answers. Reject still works."
            : mode === "not_configured"
              ? "The desktop bridge is not configured on this server — approve is paused. Reject still works."
              : "Checking desktop bridge status…"}
        </p>
      )}
      <ul className="mt-4 space-y-3">
        {visible.map((approval) => {
          const state = decisions[approval.id] ?? "idle";
          const settled = state === "approved" || state === "rejected";
          const secondsLeft = remainingSeconds(approval.expires_at, nowTick);
          const expired = secondsLeft === 0;
          const execMode =
            modes[approval.id] ??
            socialExecutionMode(approval.tool, approval.parameters, health);
          const approveDisabled =
            state === "pending" || expired || approveBlocked;
          const approveReason = expired
            ? "This approval expired and can no longer run."
            : approveBlocked
              ? BRIDGE_REASON[mode as Exclude<BridgeMode, "online" | "unknown">]
              : undefined;
          return (
            <li
              key={approval.id}
              className="rounded-[16px] border bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">
                      {approvalActionLabel(approval.tool, approval.parameters)}
                    </p>
                    {execMode === "dry_run" && (
                      <span className="rounded-full bg-soft-blue px-2 py-0.5 text-[10px] font-semibold text-primary">
                        Dry run: nothing will be posted
                      </span>
                    )}
                    {execMode === "live" && (
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] font-semibold text-green-700">
                        Live posting enabled
                      </span>
                    )}
                    {expired && !settled && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-text">
                        Expired
                      </span>
                    )}
                    {!settled && <BridgeChip mode={mode} />}
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted-text">
                    {approval.tool} · {approval.id} · task {approval.task_id} ·
                    expires in {formatRemaining(secondsLeft)}
                  </p>
                  <p className="mt-2 break-all rounded bg-muted px-3 py-2 font-mono text-[11px] text-muted-text">
                    {parameterSummary(approval.parameters)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {settled ? (
                    <span
                      className={cn(
                        "rounded-full px-3 py-1 text-[11px] font-semibold",
                        state === "approved"
                          ? "border-success-border bg-success-soft text-success-text"
                          : "border-danger-border bg-danger-soft text-danger-text",
                      )}>
                      {state === "approved"
                        ? execMode === "dry_run"
                          ? "Approved — dry run, nothing was posted"
                          : "Approved — running once"
                        : "Rejected — will never run"}
                    </span>
                  ) : (
                    <>
                      {approveReason && (
                        <span id={`approve-why-${approval.id}`} className="sr-only">
                          {approveReason}
                        </span>
                      )}
                      {approveReason ? (
                        <Tooltip content={approveReason} position="bottom">
                          <Button
                            size="sm"
                            onClick={() => void decide(approval.id, "approve")}
                            disabled={approveDisabled}
                            aria-describedby={`approve-why-${approval.id}`}>
                            <Check className="mr-1.5 size-3.5" />
                            {state === "pending" ? "Approving…" : "Approve"}
                          </Button>
                        </Tooltip>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => void decide(approval.id, "approve")}
                          disabled={approveDisabled}>
                          <Check className="mr-1.5 size-3.5" />
                          {state === "pending" ? "Approving…" : "Approve"}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void decide(approval.id, "reject")}
                        disabled={state === "pending" || expired}>
                        <X className="mr-1.5 size-3.5" />
                        Reject
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {state === "error" && decisionErrors[approval.id] && (
                <p role="alert" className="mt-2 text-[11px] text-danger-text">
                  {decisionErrorText(decisionErrors[approval.id])}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {showBridgeHelp && mode !== "unknown" && <StartBridgeDisclosure />}
    </section>
  );
}
