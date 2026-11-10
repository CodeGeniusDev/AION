import { test as base, expect, type Page } from "@playwright/test";

// Shared E2E helpers.
//
// `data-hydrated` is set on <html> by the root ThemeProvider once React has
// attached event handlers. Every spec that interacts right after a navigation
// or reload must wait on that real readiness signal via gotoReady/reloadReady
// instead of racing hydration with arbitrary timeouts.
//
// AION_E2E_CPU_THROTTLE=4 applies CDP CPU throttling to every page so flakes
// caused by slow hydration can be reproduced deterministically.

export const test = base.extend({
  page: async ({ page }, next) => {
    const rate = Number(process.env.AION_E2E_CPU_THROTTLE ?? "0");
    if (rate > 1) {
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate });
    }
    await next(page);
  },
});

export { expect };

export async function waitReady(page: Page) {
  await expect(page.locator("html")).toHaveAttribute(
    "data-hydrated",
    "true",
  );
}

export async function gotoReady(
  page: Page,
  url: string,
  options?: Parameters<Page["goto"]>[1],
) {
  await page.goto(url, options);
  await waitReady(page);
}

export async function reloadReady(page: Page) {
  await page.reload();
  await waitReady(page);
}
