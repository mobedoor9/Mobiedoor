import type { NextFunction, Request, Response } from "express";
import { UserRole } from "@prisma/client";
import { requireAuth, requireRoles } from "../auth.js";
import { prisma } from "../lib/prisma.js";
import { asyncRoute, SellMobileError } from "./errors.js";
import {
  assertCustomerJourneyReady,
  derivedNumericValuationEnabled,
  isPhoneVerificationReady,
} from "./lifecycle-service.js";

export const requireSellMobileAdmin = [
  requireAuth,
  requireRoles(UserRole.FOUNDER, UserRole.ADMIN),
];

export const requireSellMobileStaff = [
  requireAuth,
  requireRoles(UserRole.FOUNDER, UserRole.ADMIN, UserRole.STAFF),
];

export const requireSellMobileCustomer = [
  requireAuth,
  requireRoles(UserRole.CUSTOMER),
];

export function toEffectiveSellMobileFeatureState(
  state: { customerJourneyEnabled: boolean } | null,
) {
  return {
    customerJourneyEnabled: state?.customerJourneyEnabled ?? false,
    numericValuationEnabled: false as const,
  };
}

export async function getSellMobileFeatureState() {
  const state = await prisma.sellMobileFeatureState.findUnique({ where: { key: "global" } });
  return {
    customerJourneyEnabled: state?.customerJourneyEnabled ?? false,
    numericValuationEnabled: await derivedNumericValuationEnabled(),
  };
}

export const requireSellMobileJourney = asyncRoute(async (_request, response, next) => {
  const state = await getSellMobileFeatureState();
  if (!state.customerJourneyEnabled) {
    response.status(503).json({
      error: { code: "SELL_MOBILE_DISABLED", message: "Sell Mobile is not currently available." },
    });
    return;
  }
  if (!isPhoneVerificationReady() && _request.path === "/phone-verifications") {
    response.status(503).json({
      error: {
        code: "PHONE_VERIFICATION_UNAVAILABLE",
        message: "Phone verification is unavailable until a real SMS provider and secure OTP key are configured.",
      },
    });
    return;
  }
  try {
    await assertCustomerJourneyReady();
  } catch (error) {
    if (!(error instanceof SellMobileError) || error.code !== "SELL_MOBILE_NOT_READY") {
      throw error;
    }
    response.status(503).json({
      error: { code: "SELL_MOBILE_DISABLED", message: "Sell Mobile is not currently available." },
    });
    return;
  }
  next();
});

export function requireSellMobileAdminRequest(request: Request, response: Response, next: NextFunction) {
  const allowedRoles: UserRole[] = [UserRole.FOUNDER, UserRole.ADMIN];
  if (!request.user || !allowedRoles.includes(request.user.role)) {
    response.status(request.user ? 403 : 401).json({
      error: {
        code: request.user ? "FORBIDDEN" : "UNAUTHORIZED",
        message: request.user ? "You do not have permission to manage Sell Mobile." : "Authentication is required.",
      },
    });
    return;
  }
  next();
}
