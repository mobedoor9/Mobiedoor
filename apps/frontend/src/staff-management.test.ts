import { describe, expect, it } from "vitest";
import { customerPromotionRoles, staffAccountActions, staffCreationRoles } from "./staff-management.js";

describe("staff management permissions", () => {
  it("limits account creation to roles the manager may grant", () => {
    expect(staffCreationRoles("FOUNDER")).toEqual(["STAFF", "ADMIN", "FOUNDER"]);
    expect(staffCreationRoles("ADMIN")).toEqual(["STAFF"]);
  });

  it("offers customer promotions by manager role without exposing Founder assignment", () => {
    expect(customerPromotionRoles("FOUNDER")).toEqual(["ADMIN", "STAFF"]);
    expect(customerPromotionRoles("ADMIN")).toEqual(["STAFF"]);
    expect(customerPromotionRoles("STAFF")).toEqual([]);
  });

  it("shows Founder actions only to Founders and deletion only for inactive accounts", () => {
    expect(staffAccountActions("FOUNDER", "FOUNDER", false)).toEqual({
      canEdit: true,
      canToggleActive: true,
      canDelete: true,
      isProtected: false,
    });
    expect(staffAccountActions("ADMIN", "FOUNDER", false)).toEqual({
      canEdit: false,
      canToggleActive: false,
      canDelete: false,
      isProtected: true,
    });
    expect(staffAccountActions("ADMIN", "STAFF", true).canDelete).toBe(false);
    expect(staffAccountActions("ADMIN", "STAFF", false).canDelete).toBe(true);
    expect(staffAccountActions("FOUNDER", "FOUNDER", true, true).canToggleActive).toBe(false);
    expect(staffAccountActions("FOUNDER", "FOUNDER", false, true).canDelete).toBe(false);
  });
});
