/**
 * lib/messages/threads.ts
 *
 * Pure helpers for email conversations (PLAN.md §5). No I/O, unit-tested.
 *
 * Every email AOS sends in a conversation has a Reply-To of
 * reply-<token>@<our domain>. The token is random (so nobody can guess
 * another person's thread) and maps to one row in message_threads. A reply
 * lands back on that thread, person and job.
 */

const TOKEN_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o/1/l/i: survives being read aloud or retyped
const TOKEN_LENGTH = 12;

/** A random reply token. `rand` is injectable for tests. */
export function newReplyToken(rand: () => number = Math.random): string {
  let t = "";
  for (let i = 0; i < TOKEN_LENGTH; i++) t += TOKEN_ALPHABET[Math.floor(rand() * TOKEN_ALPHABET.length)];
  return t;
}

/** "reply-<token>@amplified-aos.com" */
export function replyAddress(token: string, domain: string): string {
  return `reply-${token}@${domain.toLowerCase()}`;
}

/** The domain part of an address ("jobs@amplified-aos.com" → "amplified-aos.com"). */
export function domainOf(address: string): string {
  const a = bareAddress(address);
  const at = a.lastIndexOf("@");
  return at >= 0 ? a.slice(at + 1) : "";
}

/** "Ana Ruiz <ana@x.com>" → "ana@x.com" (lower case). */
export function bareAddress(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  const m = v.match(/<([^<>\s]+@[^<>\s]+)>/);
  return (m ? m[1] : v).replace(/^mailto:/i, "").trim().toLowerCase();
}

/** "Ana Ruiz <ana@x.com>" → "Ana Ruiz"; a bare address → "". */
export function displayName(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/);
  return m ? m[1].trim() : "";
}

/**
 * The first reply token found among the addresses an email was sent to
 * (to, cc, received-for), for our domain only. null = a fresh email.
 */
export function findReplyToken(addresses: (string | null | undefined)[], domain: string): string | null {
  const d = domain.toLowerCase();
  const re = new RegExp(`^reply-([${TOKEN_ALPHABET}]{${TOKEN_LENGTH}})@${d.replace(/\./g, "\\.")}$`);
  for (const a of addresses) {
    const m = bareAddress(a).match(re);
    if (m) return m[1];
  }
  return null;
}

/** The job code in a job's own address (job-<code>@our domain), upper-case; null if none. */
export function findJobCode(addresses: (string | null | undefined)[], domain: string): string | null {
  const d = domain.toLowerCase().replace(/\./g, "\\.");
  const re = new RegExp(`^job-([a-z0-9]{4,12})@${d}$`, "i");
  for (const a of addresses) {
    const m = bareAddress(a).match(re);
    if (m) return m[1].toUpperCase();
  }
  return null;
}

/**
 * The job code the crew page puts in a question (John 12/18: everything goes
 * to jobs@ / the crew number; "Question about WWE Houston (K7QM2X)" files it
 * on the job). Returns every bracketed 4–12 letter/digit code, upper-cased;
 * the caller keeps the one that is a real job.
 */
export function jobCodesInText(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of (text ?? "").matchAll(/\(([A-Za-z0-9]{4,12})\)/g)) {
    const c = m[1].toUpperCase();
    if (/\d/.test(c) || c === m[1]) if (!out.includes(c)) out.push(c);
  }
  return out;
}

/** The subject or text the crew page pre-fills. */
export function jobQuestionPrefix(jobName: string | null | undefined, code: string): string {
  return `Question about ${jobName || "the job"} (${code.toUpperCase()})`;
}

/**
 * Which of a conversation's messages follow it to a job picked by hand.
 * Crew sends stay on the job they were sent for. A voicemail or email moves
 * whole; a text conversation can run across jobs, so only its last 7 days,
 * and only messages on no job or on the job being replaced.
 */
export function messagesToMove(
  rows: { id: string; batch_id: string | null; job_request_id: string | null; created_at: string }[],
  channel: string,
  oldJobId: string | null,
): string[] {
  const own = rows.filter((r) => !r.batch_id);
  if (channel !== "sms") return own.map((r) => r.id);
  const newest = Math.max(0, ...rows.map((r) => new Date(r.created_at).getTime()));
  return own
    .filter((r) => newest - new Date(r.created_at).getTime() <= 7 * 86400000)
    .filter((r) => !r.job_request_id || r.job_request_id === oldJobId)
    .map((r) => r.id);
}

/** "Re: RE: Fwd: Paid 12/18" → "Paid 12/18" (for showing and matching). */
export function baseSubject(subject: string | null | undefined): string {
  let s = (subject ?? "").trim();
  for (;;) {
    const next = s.replace(/^(re|fw|fwd|aw)\s*(\[\d+\])?\s*:\s*/i, "").replace(/^TEST:\s*/, "");
    if (next === s) break;
    s = next;
  }
  return s;
}

/** Subject for our reply in a thread: "Re: <their subject>", never "Re: Re:". */
export function replySubject(subject: string | null | undefined): string {
  const b = baseSubject(subject);
  return b ? `Re: ${b}` : "Re: your email";
}

/**
 * The new part of a reply: everything above the quoted earlier email
 * ("On Tue, Dec 15 … wrote:", "-----Original Message-----", "From: …" header
 * block, or a run of "> " lines). The full email is still stored; this is
 * for showing the conversation without repeating every earlier message.
 */
export function newPartOfReply(text: string | null | undefined): string {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (
      /^On .{4,200}wrote:\s*$/i.test(l) ||
      (/^On .{4,200}$/i.test(l) && /wrote:\s*$/i.test((lines[i + 1] ?? "").trim())) ||
      /^-{2,}\s*Original Message\s*-{2,}$/i.test(l) ||
      /^_{5,}$/.test(l) ||
      (/^From:\s.+/i.test(l) && lines.slice(i + 1, i + 5).some((n) => /^(Sent|Date|To|Subject):\s/i.test(n.trim()))) ||
      (/^>/.test(l) && lines.slice(i).filter((n) => n.trim()).every((n) => /^>/.test(n.trim())))
    ) {
      cut = i;
      break;
    }
  }
  const out = lines.slice(0, cut).join("\n").trim();
  return out || (text ?? "").trim();
}

/**
 * Hides numbers nobody should keep in an email log: Social Security
 * numbers (123-45-6789 / 123 45 6789), and any run of 9+ digits (bank
 * account, routing or card numbers). Phone numbers (10 digits written with
 * separators) are left alone. Keeps the last 4 so a person can still tell
 * which number it was.
 */
export function redactSensitive(text: string): { text: string; redacted: number } {
  let redacted = 0;
  let out = text.replace(/\b(\d{3})[- ](\d{2})[- ](\d{4})\b/g, (_m, _a, _b, last4: string) => {
    redacted++;
    return `[number hidden …${last4}]`;
  });
  // Card numbers written in groups: 4111 1111 1111 1111 / 4111-1111-1111-1111
  out = out.replace(/\b(?:\d{4}[- ]){3}(\d{1,4})\b/g, (_m, last: string) => {
    redacted++;
    return `[number hidden …${last}]`;
  });
  out = out.replace(/\b\d{9,19}\b/g, (m) => {
    redacted++;
    return `[number hidden …${m.slice(-4)}]`;
  });
  return { text: out, redacted };
}

/** First ~200 characters of a body on one line, for inbox lists. */
export function snippet(text: string | null | undefined, max = 200): string {
  const s = (text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Plain text from an HTML email, for when a sender gave no text part. */
export function htmlToText(html: string | null | undefined): string {
  return (html ?? "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * True for out-of-office and other automatic replies (RFC 3834 and the
 * common vendor headers), and bounces. They're kept in the conversation but
 * don't put it on the "needs a person" list.
 */
export function isAutoReply(headers: Record<string, unknown> | null | undefined, from: string | null | undefined): boolean {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) h[k.toLowerCase()] = String(v ?? "").toLowerCase();
  if (h["auto-submitted"] && h["auto-submitted"] !== "no") return true;
  if ("x-autoreply" in h || "x-autorespond" in h) return true;
  if (/^(auto_reply|bulk|junk|list)$/.test(h["precedence"] ?? "")) return true;
  return /^(mailer-daemon|postmaster)@/.test(bareAddress(from));
}
