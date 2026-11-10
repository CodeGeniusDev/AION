/** Pure presentation helpers for the pending-approval cards. Kept
 * framework-free (and import-free) so they can be unit-tested without a
 * DOM or the app's path aliases. */

/** Structural subset of DesktopHealth these helpers actually read. */
export interface BridgeHealthLike {
  reachable?: boolean;
  status?: string | null;
  configured?: boolean;
  social?: { platforms?: Record<string, string> } | null;
}

/** Human label for an approval's tool. Known desktop tools get a plain
 * action phrase; unknown ids fall back to a title-cased id. The raw tool
 * id is still rendered separately as small secondary text. */
const TOOL_LABELS: Record<string, string> = {
  file_write: "Write file",
  file_read: "Read file",
  file_copy: "Copy file",
  browser_navigate: "Open web page",
  browser_screenshot: "Capture web page",
  desktop_open_app: "Open app",
  desktop_screenshot: "Capture screen",
};

function titleCaseId(tool: string): string {
  return tool
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function capitalize(value: string): string {
  const trimmed = value.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1) : trimmed;
}

export function approvalActionLabel(
  tool: string,
  parameters: Record<string, unknown>,
): string {
  if (tool === "social_post") {
    const platform = parameters.platform;
    const name = typeof platform === "string" && platform.trim()
      ? capitalize(platform)
      : "social";
    return `Post to ${name}`;
  }
  return TOOL_LABELS[tool] ?? titleCaseId(tool);
}

/** Seconds until the approval expires (never negative). */
export function remainingSeconds(expiresAt: string, now = Date.now()): number {
  const ms = new Date(expiresAt).getTime() - now;
  return Math.max(0, Math.ceil(ms / 1000));
}

export function formatRemaining(seconds: number): string {
  if (seconds <= 0) return "expired";
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export type BridgeMode = "online" | "offline" | "not_configured" | "unknown";

/** Collapse health + any fresher SSE override into one display state.
 * "Not configured" (backend has no bridge secret) is deliberately
 * distinct from "offline" (configured but unreachable). */
export function bridgeMode(
  health: BridgeHealthLike | null,
  sseReachable: boolean | null,
): BridgeMode {
  const configured = health ? health.configured !== false : true;
  if (!configured) return "not_configured";
  const reachable = sseReachable ?? health?.reachable ?? null;
  if (reachable === false) return "offline";
  if (reachable === true) return "online";
  return "unknown";
}

/** "dry_run" | "live" for tools that have a dry-run mode (social_post),
 * derived ONLY from the bridge's own health report of its local config
 * and token vault — mirrors services/approval_service.execution_mode_for.
 * Anything short of an explicit per-platform "live" is dry_run. */
export function socialExecutionMode(
  tool: string,
  parameters: Record<string, unknown>,
  health: BridgeHealthLike | null,
): "dry_run" | "live" | null {
  if (tool !== "social_post") return null;
  const platforms = health?.social?.platforms ?? {};
  const platform =
    typeof parameters.platform === "string"
      ? parameters.platform.trim().toLowerCase()
      : "";
  return platforms[platform] === "live" ? "live" : "dry_run";
}

/** One clear sentence for a failed approve/reject. The backend's 503
 * detail already says the bridge is offline and the row stays pending;
 * the UI used to append a second, contradictory clause. Map the known
 * offline case to a single canonical sentence; pass everything else
 * through untouched. */
export function decisionErrorText(message: string): string {
  if (/bridge is offline/i.test(message)) {
    return "Desktop bridge is offline. Nothing ran and this request is still pending.";
  }
  return message;
}
