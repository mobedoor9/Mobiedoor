export const NOTIFICATION_REQUEST_TIMEOUT_MS = 10_000;

export type NotificationSettings = {
  apiKey?: string;
  from?: string;
  repairBookingRecipient?: string;
};

export function resolveNotificationSettings(
  environment: Readonly<Record<string, string | undefined>>,
): NotificationSettings {
  const settings: NotificationSettings = {};
  const apiKey = environment.RESEND_API_KEY?.trim();
  const from = environment.INQUIRY_NOTIFICATION_FROM?.trim();
  const repairBookingRecipient = environment.REPAIR_BOOKING_NOTIFICATION_EMAIL?.trim();
  if (apiKey) settings.apiKey = apiKey;
  if (from) settings.from = from;
  if (repairBookingRecipient) settings.repairBookingRecipient = repairBookingRecipient;

  return settings;
}
