import { expect, test } from "@playwright/test";

const productSlug = "sample-bulk-copra-supply";

function uniqueEmail(): string {
  return `buyer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

test.describe("cart, checkout and order journey", () => {
  test("guest adds to cart, signs up, checks out with cash on delivery and cancels", async ({
    page,
  }) => {
    const email = uniqueEmail();

    // 1. Add a product to the guest cart from its detail page.
    await page.goto(`/shop/${productSlug}/`);
    const quantity = page.getByLabel("Quantity in kilograms", { exact: true });
    await quantity.fill("5");
    await page.getByRole("button", { name: "Add to cart" }).click();
    await expect(page.getByText(/added to your cart/)).toBeVisible();

    // Header badge and cart page reflect the guest cart.
    await expect(page.locator(".header-cart__count")).toHaveText("1");
    await page.goto("/cart/");
    await expect(page.getByRole("heading", { name: "Shopping cart" })).toBeVisible();
    await expect(page.locator(".cart-line")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Sign in to checkout" })).toBeVisible();

    // 2. Signing up merges the guest cart into the new account.
    await page.goto("/account/sign-up/?next=/checkout/");
    await page.getByLabel("Full name").fill("E2E Buyer");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Phone number").fill("+91 98765 43210");
    await page.getByLabel("Password").fill("TestPass1234");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/checkout\/$/, { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();

    // 3. The checkout page prompts for the first delivery address.
    await expect(page.getByRole("heading", { name: "Add a delivery address" })).toBeVisible();
    await page.getByLabel("Full name").fill("E2E Buyer");
    await page.getByLabel("Phone number").fill("+91 98765 43210");
    await page.getByLabel("Address line 1").fill("12 Market Road");
    await page.getByLabel("City").fill("Kochi");
    await page.getByLabel("State").fill("Kerala");
    await page.getByLabel("Postal code").fill("682001");
    await page.getByRole("button", { name: "Save address" }).click();
    await expect(page.getByText("Delivery address saved.")).toBeVisible();

    // 4. Place the cash-on-delivery order.
    await expect(page.getByText("Cash on delivery", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /Place order/ }).click();
    await expect(page).toHaveURL(/\/account\/orders\/[0-9a-f-]+\/\?placed=1$/, {
      timeout: 20_000,
    });
    await expect(page.getByText("Order placed successfully.")).toBeVisible();
    await expect(page.getByText("Confirmed")).toBeVisible();

    const orderId = new URL(page.url()).pathname.split("/")[3] ?? "";
    expect(orderId).not.toBe("");

    // 5. The order appears in My Orders with its payment status.
    await page.goto("/account/orders/");
    await expect(page.getByRole("heading", { name: "My orders" })).toBeVisible();
    await expect(page.getByText(/SMC-/).first()).toBeVisible();
    await expect(page.getByText("Payment pending").first()).toBeVisible();

    // 6. Cancelling returns stock and marks the order cancelled.
    await page.goto(`/account/orders/${orderId}/`);
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Cancel order" }).click();
    await expect(page.getByText("This order was cancelled", { exact: false })).toBeVisible();
    await expect(page.getByText("Cancelled").first()).toBeVisible();
  });

  test("guests cannot open another customer's order", async ({ page }) => {
    await page.goto("/account/orders/00000000-0000-4000-8000-000000000000/");
    await expect(page).toHaveURL(/\/account\/sign-in\/\?next=/);
  });
});
