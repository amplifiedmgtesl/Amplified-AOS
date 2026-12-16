/**
 * lib/notifications/routing.ts
 *
 * Where an email actually goes. Pure, so it's unit-tested.
 *
 * Production (VERCEL_ENV=production) delivers to the real address.
 * Anywhere else (Vercel preview, local) every email goes to a test address
 * instead — the person who clicked Send, or NOTIFICATIONS_TEST_EMAIL — and
 * all copies (CC) are held back. Both are logged. So testing on dev can
 * never reach real crew or clients. (Idea from TheHub's comms module.)
 */

export function isProductionEnv(env: Record<string, string | undefined>): boolean {
  return env.VERCEL_ENV === "production";
}

export interface RouteInput {
  to: string;
  cc?: string[];
  isProduction: boolean;
  /** Where test-system mail goes: the sender's own address, else the configured test address. */
  testAddress?: string | null;
}

export interface RouteOutcome {
  /** null = nowhere safe to send it (test system with no test address): don't send. */
  deliverTo: string | null;
  cc: string[];
  /** Set when the email went somewhere other than `to`. */
  redirectedTo: string | null;
  /** CC addresses held back on the test system. */
  withheldCc: string[];
}

export function routeEmail(i: RouteInput): RouteOutcome {
  const cc = (i.cc ?? []).filter(Boolean);
  if (i.isProduction) {
    return { deliverTo: i.to, cc, redirectedTo: null, withheldCc: [] };
  }
  // Resend's own test addresses (bounced@, complained@, delivered@resend.dev)
  // reach no one; they exist to produce bounce and spam events. Let them
  // through on the test system so those can be tested.
  if (/@resend\.dev$/i.test(i.to.trim())) return { deliverTo: i.to.trim(), cc: [], redirectedTo: null, withheldCc: cc };
  const test = (i.testAddress ?? "").trim();
  if (!test) return { deliverTo: null, cc: [], redirectedTo: null, withheldCc: cc };
  return {
    deliverTo: test,
    cc: [],
    redirectedTo: test.toLowerCase() === i.to.trim().toLowerCase() ? null : test,
    withheldCc: cc,
  };
}

/** "Amplified Jobs <jobs@amplified-aos.com>"; a bare address when there's no name. */
export function formatFrom(name: string | null | undefined, email: string): string {
  const n = (name ?? "").replace(/["<>]/g, "").trim();
  return n ? `${n} <${email}>` : email;
}
