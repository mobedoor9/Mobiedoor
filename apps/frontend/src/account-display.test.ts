import { describe, expect, it } from "vitest";
import { accountNavigationLabel, CUSTOMER_ACCOUNT_WELCOME } from "./account-display.js";

describe("customer account display", () => {
  it("uses a generic greeting and navigation label only for customers", () => {
    expect(CUSTOMER_ACCOUNT_WELCOME).toBe("Welcome, User.");
    expect(accountNavigationLabel("CUSTOMER", "Sunny")).toBe("User");
  });

  it("keeps employee names unchanged in navigation", () => {
    expect(accountNavigationLabel("ADMIN", "Asha")).toBe("Asha");
    expect(accountNavigationLabel("STAFF", "Dev")).toBe("Dev");
    expect(accountNavigationLabel("FOUNDER", "Mira")).toBe("Mira");
  });
});
