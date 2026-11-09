import { test, expect, gotoReady } from "./helpers";
import type { APIRequestContext } from "@playwright/test";

const API = process.env.PLAYWRIGHT_API_ORIGIN ?? "http://127.0.0.1:3124";

async function seedApproval(
  request: APIRequestContext,
  data: Record<string, unknown>,
): Promise<{ id: string }> {
  const response = await request.post(`${API}/api/_test/seed/approval`, { data });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

function approvalCard(page: import("@playwright/test").Page, approvalId: string) {
  return page
    .getByRole("region", { name: "Pending desktop tool approvals" })
    .getByRole("listitem")
    .filter({ hasText: approvalId });
}

test.describe("Phase 3A pending-approval card UX", () => {
  test("offline bridge shows a chip and disables Approve with an explanation", async ({
    page,
    request,
  }) => {
    const approval = await seedApproval(request, {
      tool: "file_read",
      parameters: { path: "notes.txt" },
    });
    await gotoReady(page, "/desktop");

    const card = approvalCard(page, approval.id);
    await expect(card).toBeVisible({ timeout: 10_000 });
    // Human label is primary; the raw tool id stays as small secondary text.
    await expect(card.getByText("Read file", { exact: true })).toBeVisible();
    await expect(card.getByText("file_read", { exact: false })).toBeVisible();

    // Proactive offline state: warning chip + disabled Approve explained
    // via tooltip/aria-describedby. Reject stays enabled.
    await expect(card.getByText("Bridge offline")).toBeVisible({ timeout: 5_000 });
    const approve = card.getByRole("button", { name: "Approve" });
    await expect(approve).toBeDisabled();
    await expect(approve).toHaveAttribute("aria-describedby", /approve-why-/);
    await expect(card.getByRole("button", { name: "Reject" })).toBeEnabled();

    // Start-the-bridge disclosure uses the shared command constant and
    // never renders a real secret. Expand it, then check the <code>
    // element — the Desktop health strip renders the same command inline.
    const disclosure = page.getByText("How to start the bridge");
    await expect(disclosure).toBeVisible();
    await disclosure.click();
    await expect(
      page.locator("code", { hasText: "AION_AGENT_SECRET=..." }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Copy", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("aion-e2e-agent-secret")).toHaveCount(0);
  });

  test("a failed approve renders one clear error sentence, not a duplicated message", async ({
    page,
    request,
  }) => {
    const approval = await seedApproval(request, {
      tool: "file_read",
      parameters: { path: "notes.txt" },
    });
    // Pretend the bridge probe succeeds so Approve is enabled, then fail
    // the decision call with the real backend's 503 shape.
    await page.route("**/api/desktop/health", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reachable: true,
          status: "healthy",
          configured: true,
          social: null,
        }),
      }),
    );
    await page.route("**/api/approvals/*/approve", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          detail: {
            message: "Desktop bridge is offline; approval remains pending.",
            retry_hint: "start the bridge",
          },
        }),
      }),
    );
    await gotoReady(page, "/desktop");

    const card = approvalCard(page, approval.id);
    await expect(card).toBeVisible({ timeout: 10_000 });
    const approve = card.getByRole("button", { name: "Approve" });
    await expect(approve).toBeEnabled({ timeout: 5_000 });
    await approve.click();

    const alert = card.getByRole("alert");
    await expect(alert).toHaveText(
      "Desktop bridge is offline. Nothing ran and this request is still pending.",
      { timeout: 5_000 },
    );
    await expect(card).not.toContainText("did not run");
    await expect(card).not.toContainText("—");

    // The approval stays pending server-side (backend behavior unchanged).
    const record = await (
      await request.get(`${API}/api/approvals/${approval.id}`)
    ).json();
    expect(record.status).toBe("pending_approval");
  });

  test("bridge.status SSE event clears the chip live and re-enables Approve", async ({
    page,
    request,
  }) => {
    const approval = await seedApproval(request, {
      tool: "desktop_list_apps",
      parameters: {},
    });

    // Route /api/desktop/health for the WHOLE test so no real probe ever
    // reaches the backend: every real probe publishes a bridge.status SSE
    // event, and a stray "offline" event landing after the fixture's
    // "online" event would flip the chip back — the flake this prevents.
    // The approve POST below still hits the REAL backend, whose own
    // bridge probe fails — the truthful 503 path.
    let bridgeUp = false;
    await page.route("**/api/desktop/health", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reachable: bridgeUp,
          status: bridgeUp ? "healthy" : null,
          configured: true,
          social: null,
        }),
      }),
    );

    await gotoReady(page, "/desktop");
    await expect(page.getByText("Live", { exact: true }).first()).toBeVisible({
      timeout: 10_000,
    });

    const card = approvalCard(page, approval.id);
    await expect(card.getByText("Bridge offline")).toBeVisible({ timeout: 5_000 });
    await expect(card.getByRole("button", { name: "Approve" })).toBeDisabled();

    // Bridge answers again: health probes now report reachable and the
    // test-mode fixture emits a real bridge.status SSE event.
    bridgeUp = true;
    const published = await request.post(`${API}/api/_test/bridge-status`, {
      data: { reachable: true, status: "healthy" },
    });
    expect(published.ok()).toBeTruthy();

    // Chip clears and Approve re-enables without a reload.
    await expect(card.getByText("Bridge offline")).toHaveCount(0, { timeout: 5_000 });
    const approve = card.getByRole("button", { name: "Approve" });
    await expect(approve).toBeEnabled({ timeout: 5_000 });

    // Approve reaches the real backend: with no bridge running it returns
    // the truthful 503 and the row stays pending — the error is a single
    // clear sentence via role="alert".
    await approve.click();
    await expect(card.getByRole("alert")).toHaveText(
      "Desktop bridge is offline. Nothing ran and this request is still pending.",
      { timeout: 5_000 },
    );

    // A second event flips the chip back on.
    await request.post(`${API}/api/_test/bridge-status`, {
      data: { reachable: false },
    });
    await expect(card.getByText("Bridge offline")).toBeVisible({ timeout: 5_000 });
    await expect(card.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  test("social_post shows a dry-run badge derived from bridge state", async ({
    page,
    request,
  }) => {
    const approval = await seedApproval(request, {
      tool: "social_post",
      parameters: { platform: "facebook", content: "Hello AION" },
    });
    await gotoReady(page, "/desktop");

    const card = approvalCard(page, approval.id);
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card.getByText("Post to Facebook", { exact: true })).toBeVisible();
    // The bridge cannot prove live mode → the honest badge is dry-run.
    await expect(
      card.getByText("Dry run: nothing will be posted"),
    ).toBeVisible({ timeout: 5_000 });
  });

  test("an expired approval disables both buttons and shows Expired", async ({
    page,
    request,
  }) => {
    await gotoReady(page, "/desktop");
    // With SSE live there is no interval poll, so the expired row is not
    // swept away mid-assertion — the countdown drives the Expired state.
    await expect(page.getByText("Live", { exact: true }).first()).toBeVisible({
      timeout: 10_000,
    });
    const approval = await seedApproval(request, {
      tool: "file_read",
      parameters: { path: "notes.txt" },
      ttl_seconds: 3,
    });

    const card = approvalCard(page, approval.id);
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card.getByText("Expired", { exact: true })).toBeVisible({
      timeout: 8_000,
    });
    await expect(card.getByRole("button", { name: "Approve" })).toBeDisabled();
    await expect(card.getByRole("button", { name: "Reject" })).toBeDisabled();
  });
});
