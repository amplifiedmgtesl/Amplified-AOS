/**
 * lib/dialpad/webhook.ts
 *
 * Checks that a webhook really came from Dialpad. A Dialpad webhook created
 * with a secret sends its event as a JWT signed HS256 with that secret
 * (developers.dialpad.com/reference/webhookscreate):
 *
 *   body      = <header>.<payload>.<signature>   (base64url parts)
 *   signature = base64url(HMAC-SHA256(secret, "<header>.<payload>"))
 *
 * Only HS256 is accepted (a token claiming "none" or another algorithm is
 * refused). If the token carries an "exp" claim, an expired one is refused.
 * Pure apart from node:crypto; unit-tested.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export type DialpadVerify =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; reason: string };

function b64urlDecode(part: string): Buffer {
  return Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function b64urlEncode(buf: Buffer): string {
  return buf.toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Sign a payload the way Dialpad does (used by the tests). */
export function signDialpadEvent(secret: string, payload: Record<string, unknown>): string {
  const header = b64urlEncode(Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64urlEncode(Buffer.from(JSON.stringify(payload)));
  const sig = b64urlEncode(createHmac("sha256", secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

export function verifyDialpadEvent(
  secret: string | null | undefined,
  raw: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): DialpadVerify {
  if (!secret) return { ok: false, reason: "no webhook secret configured" };
  const token = raw.trim();
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "not a signed event" };
  const [h, p, s] = parts;

  let header: any;
  let payload: any;
  try {
    header = JSON.parse(b64urlDecode(h).toString("utf8"));
    payload = JSON.parse(b64urlDecode(p).toString("utf8"));
  } catch {
    return { ok: false, reason: "unreadable event" };
  }
  if (header?.alg !== "HS256") return { ok: false, reason: "unexpected signing method" };

  const expected = Buffer.from(b64urlEncode(createHmac("sha256", secret).update(`${h}.${p}`).digest()));
  const given = Buffer.from(s);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "signature does not match" };
  }
  if (typeof payload?.exp === "number" && payload.exp < nowSeconds) return { ok: false, reason: "event expired" };
  if (!payload || typeof payload !== "object") return { ok: false, reason: "empty event" };
  return { ok: true, payload };
}
