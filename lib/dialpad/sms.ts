/**
 * lib/dialpad/sms.ts
 *
 * Pure helpers for texts AOS sends. Unit-tested.
 *
 * - routeSms: where a text actually goes. Production sends to the real
 *   number. Anywhere else (Vercel preview, local) every text goes to the test
 *   number (DIALPAD_TEST_NUMBER) instead, so dev testing can never text real
 *   crew. No test number → not sent.
 * - toE164: "+16145550100" from any US format.
 * - smsSegments: how many billed pieces a text is (Dialpad charges per piece).
 */

import { phoneKey } from "./events";

export function toE164(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (/^\+\d{8,15}$/.test(raw.replace(/[\s().-]/g, ""))) {
    const plus = raw.replace(/[\s().-]/g, "");
    if (!plus.startsWith("+1") || plus.length === 12) return plus;
  }
  const k = phoneKey(raw);
  return k ? `+1${k}` : null;
}

export interface SmsRoute {
  /** null = nowhere safe to send it: don't send. */
  deliverTo: string | null;
  /** Set when the text went somewhere other than the person's number. */
  redirectedTo: string | null;
}

export function routeSms(i: { to: string; isProduction: boolean; testNumber?: string | null }): SmsRoute {
  const to = toE164(i.to);
  if (i.isProduction) return { deliverTo: to, redirectedTo: null };
  const test = toE164(i.testNumber);
  if (!test) return { deliverTo: null, redirectedTo: null };
  return { deliverTo: test, redirectedTo: to === test ? null : test };
}

// GSM-7 basic set; anything else (emoji, curly quotes) makes the text Unicode.
const GSM7 =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ ÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM7_EXT = "^{}\\[~]|€";

/**
 * Plain characters for look-alikes that would switch a text to the costlier
 * 70-character format: long dashes, curly quotes, ellipsis, odd spaces.
 * Emoji are left alone (the counter shows them).
 */
export function plainSmsText(text: string): string {
  return text
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\u00A0\u2009\u202F]/g, " ");
}

export function smsSegments(text: string): { chars: number; segments: number; unicode: boolean } {
  const chars = [...text];
  const unicode = chars.some((c) => !GSM7.includes(c) && !GSM7_EXT.includes(c));
  if (unicode) {
    const n = chars.length;
    return { chars: n, segments: n === 0 ? 0 : n <= 70 ? 1 : Math.ceil(n / 67), unicode };
  }
  const n = chars.reduce((sum, c) => sum + (GSM7_EXT.includes(c) ? 2 : 1), 0);
  return { chars: n, segments: n === 0 ? 0 : n <= 160 ? 1 : Math.ceil(n / 153), unicode };
}
