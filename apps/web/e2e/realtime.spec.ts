import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, gotoReady, reloadReady } from "./helpers";
import type { APIRequestContext, Page } from "@playwright/test";

const API = process.env.PLAYWRIGHT_API_ORIGIN ?? "http://127.0.0.1:3124";
const BRIDGE_PORT = Number(process.env.PLAYWRIGHT_BRIDGE_PORT ?? 3180);
const BRIDGE_SECRET = process.env.AION_LIVE_TEST_SECRET ?? "aion-live-e2e-secret";
const PYTHON = process.env.PYTHON_BIN ?? "/Library/Frameworks/Python.framework/Versions/3.14/bin/python3";
const BRIDGE_ROOT = process.env.PLAYWRIGHT_LIVE_WORKSPACE ?? "";
const BRIDGE_PYTHONPATH = join(process.cwd(), "../..", "desktop");

type SseClient = {
  response: Response;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  decoder: TextDecoder;
  buffered: string;
  controller: AbortController;
};

function parseFrame(raw: string): { id?: number; event?: string; data: string } {
  const lines = raw.split("\n");
  const id = lines.find((line) => line.startsWith("id: "));
  const event = lines.find((line) => line.startsWith("event: "));
  const data = lines
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice(6))
    .join("\n");
  return {
    id: id ? Number(id.slice(4)) : undefined,
    event: event?.slice(7),
    data,
  };
}

async function openSse(lastEventId?: number): Promise<SseClient> {
  const controller = new AbortController();
  const response = await fetch(`${API}/api/stream`, {
    signal: controller.signal,
    headers: lastEventId ? { "Last-Event-ID": String(lastEventId) } : undefined,
  });
  expect(response.ok).toBeTruthy();
  return {
    response,
    reader: response.body!.getReader(),
    decoder: new TextDecoder(),
    buffered: "",
    controller,
  };
}

async function nextSseFrame(client: SseClient): Promise<ReturnType<typeof parseFrame>> {
  while (!client.buffered.includes("\n\n")) {
    const chunk = await client.reader.read();
    if (chunk.done) throw new Error("SSE stream ended before a complete frame");
    client.buffered += client.decoder.decode(chunk.value, { stream: true });
  }
  const separator = client.buffered.indexOf("\n\n");
  const raw = client.buffered.slice(0, separator);
  client.buffered = client.buffered.slice(separator + 2);
  return parseFrame(raw);
}

async function waitForBridge(): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${BRIDGE_PORT}/health`);
      if (response.ok) return;
    } catch {
      // The bridge process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Live desktop bridge did not become healthy");
}

function startBridge(): ChildProcessWithoutNullStreams {
  return spawn(
    PYTHON,
    ["-c", `from aion_desktop.bridge import main; main(port=${BRIDGE_PORT})`],
    {
      cwd: BRIDGE_ROOT,
      env: {
        ...process.env,
        PYTHONPATH: BRIDGE_PYTHONPATH,
        AION_AGENT_SECRET: BRIDGE_SECRET,
      },
      stdio: "pipe",
    },
  );
}

async function waitForApprovalStatus(
  request: APIRequestContext,
  approvalId: string,
  status: string,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 5_000;
  let latest: Record<string, unknown> = {};
  while (Date.now() < deadline) {
    latest = await (await request.get(`${API}/api/approvals/${approvalId}`)).json();
    if (latest.status === status) return latest;
    if (latest.status === "failed") {
      throw new Error(`Approval ${approvalId} failed: ${String(latest.error ?? "unknown error")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Approval ${approvalId} did not reach ${status}: ${JSON.stringify(latest)}`);
}

async function expectBridgeReason(page: Page): Promise<void> {
  await expect(
    page.getByText(/Configured bridge is offline|Desktop bridge is offline|Agent bridge offline/).first(),
  ).toBeVisible({ timeout: 5_000 });
}

test.describe("Phase 2E live processes", () => {
  test.skip(
    process.env.AION_LIVE_E2E !== "1",
    "Run with AION_LIVE_E2E=1 to start the real desktop bridge against an isolated workspace.",
  );
  test.describe.configure({ mode: "serial" });

  let bridge: ChildProcessWithoutNullStreams;

  test.beforeAll(async () => {
    bridge = startBridge();
    await waitForBridge();
  });

  test.afterAll(() => {
    bridge?.kill("SIGTERM");
  });

  test("syncs task and approval, executes file_write exactly once, and recovers truthfully", async ({
    browser,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const dashboard = await contextA.newPage();
    await Promise.all([gotoReady(pageA, "/desktop"), gotoReady(pageB, "/desktop"), gotoReady(dashboard, "/dashboard")]);
    await expect(pageB.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 10_000 });

    const taskTitle = `Live task ${Date.now()}`;
    const seededTask = await contextA.request.post(`${API}/api/_test/seed/task`, {
      data: { title: taskTitle, agent: "Planner Agent", status: "completed" },
    });
    expect(seededTask.ok()).toBeTruthy();
    const tasksB = await contextB.newPage();
    await gotoReady(tasksB, "/tasks");
    await expect(tasksB.getByText(taskTitle, { exact: true })).toBeVisible({ timeout: 2_000 });

    const workspace = process.env.PLAYWRIGHT_LIVE_WORKSPACE!;
    const filePath = join(workspace, "desktop_workspace", `live-${Date.now()}.txt`);
    const content = `AION live write ${Date.now()}`;
    const created = await contextA.request.post(`${API}/api/_test/seed/approval`, {
      data: { tool: "file_write", parameters: { path: filePath, content } },
    });
    expect(created.ok()).toBeTruthy();
    const approval = (await created.json()) as { id: string };
    await expect(pageB.getByText(approval.id, { exact: false }).first()).toBeVisible({ timeout: 2_000 });
    console.error(`LIVE TASK/APPROVAL task=${taskTitle} approval=${approval.id} visible_in_context_b=true`);

    const approved = await contextA.request.post(`${API}/api/approvals/${approval.id}/approve`);
    expect(approved.status()).toBe(202);
    await waitForApprovalStatus(contextA.request, approval.id, "completed");
    expect(readFileSync(filePath, "utf8")).toBe(content);
    const audit = await (await contextA.request.get(`${API}/api/audit?approval_id=${approval.id}`)).json();
    expect(audit.items.filter((item: { event: string }) => item.event === "executed")).toHaveLength(1);
    await expect(pageA.getByText("completed", { exact: true }).first()).toBeVisible({ timeout: 2_000 });
    await expect(pageB.getByText("completed", { exact: true }).first()).toBeVisible({ timeout: 2_000 });

    const healthyDashboard = await (await contextA.request.get(`${API}/api/dashboard`)).json();
    bridge.kill("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const offlineHealth = await contextA.request.get(`${API}/api/desktop/health`);
    expect((await offlineHealth.json()).reachable).toBe(false);
    await expectBridgeReason(pageA);
    const offlineDashboard = await (await contextA.request.get(`${API}/api/dashboard`)).json();
    expect(offlineDashboard.system_health).toBeLessThan(healthyDashboard.system_health);
    expect(
      offlineDashboard.system_health_detail.components.find(
        (component: { name: string }) => component.name === "Desktop Bridge",
      ).status,
    ).toBe("unavailable");
    console.error(
      `LIVE HEALTH score_before=${healthyDashboard.system_health} score_after=${offlineDashboard.system_health} bridge=unavailable`,
    );

    const pending = await contextA.request.post(`${API}/api/_test/seed/approval`, {
      data: { tool: "file_write", parameters: { path: join(workspace, "desktop_workspace", "retry.txt"), content: "retry" } },
    });
    const pendingApproval = (await pending.json()) as { id: string };
    const pendingRow = pageB.getByRole("region", { name: "Pending desktop tool approvals" }).getByRole("listitem").filter({ hasText: pendingApproval.id });
    await expect(pendingRow).toBeVisible({ timeout: 2_000 });
    await pendingRow.getByRole("button", { name: "Approve" }).click();
    await expect(pendingRow).toContainText("Desktop bridge is offline", { timeout: 2_000 });
    const pendingRowState = await (await contextA.request.get(`${API}/api/approvals/${pendingApproval.id}`)).json();
    expect(pendingRowState.status).toBe("pending_approval");
    console.error(`LIVE DB ROW after_503 ${JSON.stringify({ id: pendingRowState.id, status: pendingRowState.status, error: pendingRowState.error })}`);

    bridge = startBridge();
    await waitForBridge();
    const onlineHealth = await contextA.request.get(`${API}/api/desktop/health`);
    expect((await onlineHealth.json()).reachable).toBe(true);
    await expect(pageB.getByText("Agent bridge online", { exact: true })).toBeVisible({ timeout: 5_000 });
    await pendingRow.getByRole("button", { name: "Approve" }).click();
    await waitForApprovalStatus(contextA.request, pendingApproval.id, "completed");
    console.error(`LIVE BRIDGE restarted=true approval=${pendingApproval.id} status=completed`);

    await pageB.route("**/api/stream**", (route) => route.abort());
    await reloadReady(pageB);
    await expect(pageB.getByText("Reconnecting", { exact: true }).first()).toBeVisible({ timeout: 3_000 });
    await pageB.unroute("**/api/stream**");
    await expect(pageB.getByText("Live", { exact: true }).first()).toBeVisible({ timeout: 5_000 });

    await tasksB.close();
    await dashboard.close();
    await pageA.close();
    await pageB.close();
    await contextA.close();
    await contextB.close();
  });

  test("resumes SSE by Last-Event-ID without secrets or raw parameters", async ({ request }) => {
    const first = await openSse();
    const connected = await nextSseFrame(first);
    expect(connected.event).toBe("connected");
    const seeded = await request.post(`${API}/api/_test/seed/task`, {
      data: { title: "SSE first", agent: "Planner Agent", status: "completed" },
    });
    expect(seeded.ok()).toBeTruthy();
    const firstEvent = await nextSseFrame(first);
    expect(firstEvent.id).toBeDefined();
    const captured = [firstEvent.data];
    first.controller.abort();

    const secondSeed = await request.post(`${API}/api/_test/seed/task`, {
      data: { title: "SSE resumed", agent: "Planner Agent", status: "completed" },
    });
    expect(secondSeed.ok()).toBeTruthy();
    const resumed = await openSse(firstEvent.id);
    const replay = await nextSseFrame(resumed);
    const secondEvent = replay.event === "connected" ? await nextSseFrame(resumed) : replay;
    captured.push(secondEvent.data);
    expect(secondEvent.id).toBeGreaterThan(firstEvent.id!);
    expect(secondEvent.event).toBe("task.updated");
    resumed.controller.abort();

    const raw = captured.join("\n");
    console.error(`LIVE SSE EVENT IDS before=${firstEvent.id} after=${secondEvent.id}`);
    console.error(`LIVE SSE PAYLOADS ${raw}`);
    expect(raw).not.toMatch(/AION_AGENT_SECRET|X-Aion-Secret|token_hash|approval_token|grant_token|content/);
  });
});
