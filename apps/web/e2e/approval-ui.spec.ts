import { test, expect } from "@playwright/test";
import {
  approvalActionLabel,
  bridgeMode,
  decisionErrorText,
  formatRemaining,
  remainingSeconds,
  socialExecutionMode,
} from "../lib/approval-ui";

// Pure unit tests for the approval-card helpers — no browser needed,
// but they run inside the isolated Playwright project like every spec.

test.describe("approvalActionLabel", () => {
  test("maps known desktop tools to human labels", () => {
    expect(approvalActionLabel("file_write", {})).toBe("Write file");
    expect(approvalActionLabel("file_read", {})).toBe("Read file");
    expect(approvalActionLabel("file_copy", {})).toBe("Copy file");
    expect(approvalActionLabel("browser_navigate", {})).toBe("Open web page");
    expect(approvalActionLabel("browser_screenshot", {})).toBe("Capture web page");
    expect(approvalActionLabel("desktop_open_app", {})).toBe("Open app");
    expect(approvalActionLabel("desktop_screenshot", {})).toBe("Capture screen");
  });

  test("social_post includes the platform from params", () => {
    expect(
      approvalActionLabel("social_post", { platform: "facebook" }),
    ).toBe("Post to Facebook");
    expect(approvalActionLabel("social_post", {})).toBe("Post to social");
  });

  test("unknown ids fall back to a title-cased id", () => {
    expect(approvalActionLabel("custom_tool", {})).toBe("Custom Tool");
    expect(approvalActionLabel("desktop_list_apps", {})).toBe("Desktop List Apps");
  });
});

test.describe("expiry countdown", () => {
  test("remainingSeconds never goes negative", () => {
    const past = new Date(Date.now() - 5_000).toISOString();
    const future = new Date(Date.now() + 90_000).toISOString();
    expect(remainingSeconds(past)).toBe(0);
    expect(remainingSeconds(future)).toBeGreaterThan(88);
    expect(remainingSeconds(future)).toBeLessThanOrEqual(90);
  });

  test("formatRemaining renders s / m s / expired", () => {
    expect(formatRemaining(0)).toBe("expired");
    expect(formatRemaining(45)).toBe("45s");
    expect(formatRemaining(125)).toBe("2m 5s");
  });
});

test.describe("bridgeMode", () => {
  const base = { reachable: false, status: null };

  test("not configured beats offline", () => {
    expect(
      bridgeMode({ ...base, configured: false, reachable: true }, null),
    ).toBe("not_configured");
  });

  test("configured but unreachable is offline", () => {
    expect(bridgeMode({ ...base, configured: true }, null)).toBe("offline");
  });

  test("reachable is online; no data is unknown", () => {
    expect(
      bridgeMode({ reachable: true, status: "healthy", configured: true }, null),
    ).toBe("online");
    expect(bridgeMode(null, null)).toBe("unknown");
  });

  test("a fresher SSE reachable value wins over stale health", () => {
    expect(bridgeMode({ ...base, configured: true }, true)).toBe("online");
    expect(
      bridgeMode({ reachable: true, status: "healthy", configured: true }, false),
    ).toBe("offline");
  });
});

test.describe("socialExecutionMode", () => {
  const live = {
    reachable: true,
    status: "healthy",
    social: { live_enabled: true, platforms: { facebook: "live", pinterest: "dry_run" } },
  };

  test("live only on an explicit per-platform live report", () => {
    expect(
      socialExecutionMode("social_post", { platform: "facebook" }, live),
    ).toBe("live");
    expect(
      socialExecutionMode("social_post", { platform: "pinterest" }, live),
    ).toBe("dry_run");
    expect(
      socialExecutionMode("social_post", { platform: "tiktok" }, live),
    ).toBe("dry_run");
  });

  test("missing health or social block is dry_run, never live", () => {
    expect(socialExecutionMode("social_post", { platform: "facebook" }, null)).toBe("dry_run");
    expect(
      socialExecutionMode("social_post", { platform: "facebook" }, { reachable: true, status: null }),
    ).toBe("dry_run");
  });

  test("non-social tools have no mode", () => {
    expect(socialExecutionMode("file_write", {}, live)).toBeNull();
  });
});

test.describe("decisionErrorText", () => {
  test("bridge-offline errors collapse to one clear sentence", () => {
    expect(
      decisionErrorText("Desktop bridge is offline; approval remains pending."),
    ).toBe("Desktop bridge is offline. Nothing ran and this request is still pending.");
  });

  test("other errors pass through untouched", () => {
    expect(decisionErrorText("Approval cannot be claimed (status: rejected).")).toBe(
      "Approval cannot be claimed (status: rejected).",
    );
  });
});
