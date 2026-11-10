import { test, expect, gotoReady, reloadReady } from "./helpers";

const API = process.env.PLAYWRIGHT_API_ORIGIN ?? "http://127.0.0.1:3124";

test.describe("Phase 2C realtime transport", () => {
  test("delivers a task to a second context and recovers after SSE abort", async ({
    browser,
    request,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    await gotoReady(pageB, "/tasks");
    await expect(pageB.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 10_000 });

    const title = `Realtime task ${Date.now()}`;
    const response = await request.post(`${API}/api/_test/seed/task`, {
      data: { title, agent: "Planner Agent", status: "completed" },
    });
    expect(response.ok()).toBeTruthy();
    await expect(pageB.getByText(title, { exact: true })).toBeVisible({ timeout: 2_000 });

    await pageB.route("**/api/stream**", (route) => route.abort());
    await reloadReady(pageB);
    await expect(pageB.getByText("Reconnecting", { exact: true }).first()).toBeVisible({ timeout: 3_000 });
    await pageB.unroute("**/api/stream**");
    await expect(pageB.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 5_000 });

    await pageA.close();
    await pageB.close();
    await contextA.close();
    await contextB.close();
  });

  test("syncs a created approval and its decision across contexts", async ({ browser }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    await Promise.all([gotoReady(pageA, "/tasks"), gotoReady(pageB, "/tasks")]);
    await expect(pageB.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 10_000 });

    const created = await contextA.request.post(`${API}/api/_test/seed/approval`, {
      data: { tool: "desktop_list_apps", parameters: {} },
    });
    expect(created.ok()).toBeTruthy();
    const approval = await created.json();
    await expect(pageB.getByText(approval.id, { exact: false })).toBeVisible({ timeout: 2_000 });

    const decision = await contextA.request.post(`${API}/api/approvals/${approval.id}/approve`);
    expect([202, 502, 503]).toContain(decision.status());
    if (decision.status() === 503) {
      // Truthful 2D behavior: an offline bridge cannot claim the row.
      await expect(pageA.getByText(approval.id, { exact: false })).toBeVisible({ timeout: 2_000 });
      await expect(pageB.getByText(approval.id, { exact: false })).toBeVisible({ timeout: 2_000 });
    } else {
      await expect(pageA.getByText(approval.id, { exact: false })).toHaveCount(0, { timeout: 2_000 });
      await expect(pageB.getByText(approval.id, { exact: false })).toHaveCount(0, { timeout: 2_000 });
    }

    await contextA.close();
    await contextB.close();
  });
});
