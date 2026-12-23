export type AccountRole = "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER";

export function accountNavigationLabel(role: AccountRole, name: string) {
  return role === "CUSTOMER" ? "User" : name;
}

export const CUSTOMER_ACCOUNT_WELCOME = "Welcome, User.";
