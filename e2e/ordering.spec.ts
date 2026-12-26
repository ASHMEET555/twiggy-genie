import { expect, test } from "@playwright/test";

test("landing, login, discover, checkout, and connect pages work", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Say what you want/i })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await page.getByLabel("Email").fill("demo@example.test");
  await page.getByLabel("Password").fill("twiggy-demo");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("textbox", { name: "Message Genie" })).toBeVisible();
  await page.evaluate(async () => {
    await fetch("/api/cart/reset", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotency_key: crypto.randomUUID() }),
    });
  });

  await page.getByRole("link", { name: "Discover" }).click();
  await expect(page.getByRole("heading", { name: "Discover" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Add" }).first().click();

  await page.getByRole("link", { name: "Chat" }).click();
  await expect(page.getByRole("complementary", { name: "Your ticket" })).toBeVisible();
  const newChat = page.getByRole("button", { name: "Start a new chat" });
  if (await newChat.isVisible().catch(() => false)) {
    await newChat.click();
  }
  await page.getByRole("button", { name: "Check order" }).click();
  await expect(page.getByRole("button", { name: "Yes, place the order" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Yes, place the order" }).click();
  const secondYes = page.getByRole("button", { name: /Yes, order for/ });
  if (await secondYes.isVisible().catch(() => false)) {
    await secondYes.click();
  }
  await expect(page.getByRole("link", { name: "Order details" })).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("link", { name: "Orders" }).click();
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
  await page.getByRole("link", { name: "Connect" }).click();
  await expect(
    page.getByRole("heading", { name: "Connect an assistant" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Tools this server exposes" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Evals" }).click();
  await expect(page.getByRole("heading", { name: "Evaluation results" })).toBeVisible();
});
