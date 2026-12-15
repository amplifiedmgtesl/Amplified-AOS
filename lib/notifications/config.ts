/**
 * lib/notifications/config.ts
 *
 * Server-only. Reads notification settings from env. Importing this on the
 * client would be a mistake — it's only referenced by dispatch.ts / the API
 * route / the provider factory.
 */

import "server-only";
import { formatFrom, isProductionEnv } from "./routing";

export interface NotificationConfig {
  /** Hard kill-switch. Off unless NOTIFICATIONS_ENABLED is exactly "true": messages are logged (status='queued') but never sent. */
  enabled: boolean;
  /** Verified sending address, e.g. "jobs@amplified-aos.com". */
  fromEmail: string;
  /** Display name on the From line, e.g. "Amplified Jobs". */
  fromName: string;
  /** The full From header: "Amplified Jobs <jobs@amplified-aos.com>". */
  from: string;
  /** Always-CC address for the paper trail (e.g. John). Empty = no auto-CC. */
  ccEmail: string | null;
  /** Twilio sending number, E.164. */
  smsFrom: string | null;
  /** True only on the production deployment. Elsewhere email is redirected (see routing.ts). */
  isProduction: boolean;
  /** Test-system fallback address when there's no signed-in sender (automated emails). */
  testEmail: string | null;
}

export function getConfig(): NotificationConfig {
  const fromEmail = process.env.NOTIFICATIONS_FROM_EMAIL || "noreply@example.com";
  const fromName = process.env.NOTIFICATIONS_FROM_NAME ?? "Amplified Jobs";
  return {
    // Default OFF (changed 12/15 from default-on): nothing sends until
    // NOTIFICATIONS_ENABLED=true is set on purpose.
    enabled: process.env.NOTIFICATIONS_ENABLED === "true",
    fromEmail,
    fromName,
    from: formatFrom(fromName, fromEmail),
    ccEmail: process.env.NOTIFICATIONS_CC_EMAIL || null,
    smsFrom: process.env.TWILIO_FROM_NUMBER || null,
    isProduction: isProductionEnv(process.env),
    testEmail: process.env.NOTIFICATIONS_TEST_EMAIL || process.env.NOTIFICATIONS_CC_EMAIL || null,
  };
}
