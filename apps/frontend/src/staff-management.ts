export type StaffManagementRole = "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER";
export type ManagedAccountRole = StaffManagementRole;

export function staffCreationRoles(actorRole: StaffManagementRole) {
  return actorRole === "FOUNDER" ? ["STAFF", "ADMIN", "FOUNDER"] as const : ["STAFF"] as const;
}

export function customerPromotionRoles(actorRole: StaffManagementRole) {
  return actorRole === "FOUNDER" ? ["ADMIN", "STAFF"] as const : actorRole === "ADMIN" ? ["STAFF"] as const : [];
}

export function staffAccountActions(actorRole: StaffManagementRole, targetRole: ManagedAccountRole, isActive: boolean, isSelf = false) {
  const canManage = actorRole === "FOUNDER" || (actorRole === "ADMIN" && targetRole !== "FOUNDER");
  return {
    canEdit: canManage,
    canToggleActive: canManage && !isSelf,
    canDelete: canManage && !isActive && !isSelf,
    isProtected: targetRole === "FOUNDER" && actorRole !== "FOUNDER",
  };
}
