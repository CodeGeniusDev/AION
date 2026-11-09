import { test, expect, gotoReady, reloadReady } from "./helpers";

for (const theme of ["dark", "light"] as const) {
  test(`Workflows is real in ${theme} mode`, async ({ browser }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    await pageA.addInitScript((value) => localStorage.setItem("aion-theme", value), theme);
    await pageB.addInitScript((value) => localStorage.setItem("aion-theme", value), theme);
    const api = "http://127.0.0.1:3124";
    await pageA.request.post(`${api}/api/_test/reset`);
    await gotoReady(pageA, "/workflows");
    const existing = await (await pageA.request.get(`${api}/api/workflows`)).json() as { items: Array<{ id: string }> };
    for (const workflow of existing.items) {
      await pageA.request.delete(`${api}/api/workflows/${workflow.id}`);
    }
    await reloadReady(pageA);
    await expect(pageA.getByText("No workflows yet")).toBeVisible();

    await pageA.getByRole("button", { name: "Use template" }).first().click();
    await expect(pageA.getByRole("heading", { name: "Research brief", exact: true })).toBeVisible();
    await gotoReady(pageB, "/workflows");
    await expect(pageB.getByRole("heading", { name: "Research brief", exact: true })).toBeVisible();

    const runButton = pageA.getByRole("button", { name: /Run Research brief/i });
    await runButton.click();
    await pageA.getByPlaceholder("Describe the task for this run...").fill("Summarize the workflow test");
    await pageA.getByRole("button", { name: "Run", exact: true }).click();
    await expect(pageA.getByText("completed")).toBeVisible({ timeout: 15_000 });
    await expect(pageB.getByText("1 total runs")).toBeVisible({ timeout: 2_000 });

    await pageA.getByRole("button", { name: /Show history for Research brief/i }).click();
    await expect(pageA.getByText("Run history")).toBeVisible();
    pageA.once("dialog", (dialog) => void dialog.accept());
    await pageA.getByRole("button", { name: /Delete Research brief/i }).click();
    await expect(pageA.getByText("No workflows yet")).toBeVisible();

    await contextA.close();
    await contextB.close();
  });
}
