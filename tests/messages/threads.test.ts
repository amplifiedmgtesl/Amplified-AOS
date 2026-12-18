import { describe, expect, it } from "vitest";
import {
  bareAddress,
  baseSubject,
  displayName,
  domainOf,
  findReplyToken,
  newPartOfReply,
  newReplyToken,
  redactSensitive,
  replyAddress,
  replySubject,
  snippet,
} from "@/lib/messages/threads";
import { signWebhook, verifyWebhook } from "@/lib/notifications/webhook-signature";

describe("reply tokens and addresses", () => {
  it("makes a 12-character token from the safe alphabet", () => {
    const t = newReplyToken();
    expect(t).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{12}$/);
  });

  it("finds the token in a reply address, any case, with a display name", () => {
    const t = "k7f3abcdmnpq";
    const addr = replyAddress(t, "Amplified-AOS.com");
    expect(addr).toBe("reply-k7f3abcdmnpq@amplified-aos.com");
    expect(findReplyToken(["jobs@amplified-aos.com", `"Amplified Jobs" <${addr.toUpperCase()}>`], "amplified-aos.com")).toBe(t);
  });

  it("ignores tokens on other domains and plain addresses", () => {
    expect(findReplyToken(["reply-k7f3abcdmnpq@evil.com", "jobs@amplified-aos.com"], "amplified-aos.com")).toBeNull();
    expect(findReplyToken([null, undefined, ""], "amplified-aos.com")).toBeNull();
  });

  it("parses names and addresses", () => {
    expect(bareAddress("Ana Ruiz <Ana@X.com>")).toBe("ana@x.com");
    expect(bareAddress("mailto:bo@y.org")).toBe("bo@y.org");
    expect(displayName('"Ruiz, Ana" <ana@x.com>')).toBe("Ruiz, Ana");
    expect(displayName("ana@x.com")).toBe("");
    expect(domainOf("Amplified Jobs <jobs@amplified-aos.com>")).toBe("amplified-aos.com");
  });
});

describe("subjects", () => {
  it("strips reply and forward prefixes and the test marker", () => {
    expect(baseSubject("RE: Re: Fwd: Paid 12/18")).toBe("Paid 12/18");
    expect(baseSubject("Re: TEST: Your hours")).toBe("Your hours");
    expect(replySubject("Re: Re: Paid 12/18")).toBe("Re: Paid 12/18");
    expect(replySubject("")).toBe("Re: your email");
  });
});

describe("newPartOfReply", () => {
  it("cuts the Gmail quote", () => {
    const t = "Thanks, got it.\n\nOn Tue, Dec 15, 2026 at 7:47 PM Amplified Jobs <jobs@amplified-aos.com> wrote:\n> Hi Adam,\n> hours";
    expect(newPartOfReply(t)).toBe("Thanks, got it.");
  });

  it("cuts a Gmail quote whose 'wrote:' wrapped to the next line", () => {
    const t = "Ok\n\nOn Tue, Dec 15, 2026 at 7:47 PM Amplified Jobs <\njobs@amplified-aos.com> wrote:\n> Hi";
    expect(newPartOfReply(t)).toBe("Ok");
  });

  it("cuts an Outlook header block", () => {
    const t = "When is payday?\n\nFrom: Amplified Jobs <jobs@amplified-aos.com>\nSent: Tuesday\nTo: me\nSubject: Hours";
    expect(newPartOfReply(t)).toBe("When is payday?");
  });

  it("keeps everything when nothing is quoted, or when it's all quote", () => {
    expect(newPartOfReply("Line 1\nLine 2")).toBe("Line 1\nLine 2");
    expect(newPartOfReply("> only quote")).toBe("> only quote");
  });

  it("keeps a reply that answers inline below a quote", () => {
    const t = "> When?\nFriday works.";
    expect(newPartOfReply(t)).toBe(t);
  });
});

describe("redactSensitive", () => {
  it("hides SSNs, card and account numbers, keeping the last 4", () => {
    const r = redactSensitive("SSN 123-45-6789, card 4111 1111 1111 1234, acct 000123456789");
    expect(r.text).toBe("SSN [number hidden …6789], card [number hidden …1234], acct [number hidden …6789]");
    expect(r.redacted).toBe(3);
  });

  it("leaves phone numbers, dates, money and hours alone", () => {
    const s = "Call 614-747-6045 or (614) 747-6045 about 12/18/2026, $1,175.00 for 47 hrs, job 482";
    expect(redactSensitive(s)).toEqual({ text: s, redacted: 0 });
  });
});

describe("snippet", () => {
  it("flattens and shortens", () => {
    expect(snippet("a\n\n b   c")).toBe("a b c");
    expect(snippet("x".repeat(300), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("webhook signatures", () => {
  const secret = `whsec_${Buffer.from("test-secret-key-0123456789").toString("base64")}`;
  const body = '{"type":"email.received"}';
  const now = 1_800_000_000;
  const sig = signWebhook(secret, "msg_1", String(now), body);

  it("accepts a correct signature among several", () => {
    expect(verifyWebhook(secret, { id: "msg_1", timestamp: String(now), signature: `v1,bogus v1,${sig}` }, body, now)).toEqual({ ok: true });
  });

  it("refuses a changed body, an old timestamp, missing headers or no secret", () => {
    expect(verifyWebhook(secret, { id: "msg_1", timestamp: String(now), signature: `v1,${sig}` }, body + " ", now).ok).toBe(false);
    expect(verifyWebhook(secret, { id: "msg_1", timestamp: String(now), signature: `v1,${sig}` }, body, now + 301).ok).toBe(false);
    expect(verifyWebhook(secret, { id: null, timestamp: String(now), signature: `v1,${sig}` }, body, now).ok).toBe(false);
    expect(verifyWebhook("", { id: "msg_1", timestamp: String(now), signature: `v1,${sig}` }, body, now).ok).toBe(false);
  });
});

import { htmlToText, isAutoReply } from "@/lib/messages/threads";

describe("htmlToText", () => {
  it("keeps line breaks and decodes entities", () => {
    expect(htmlToText("<style>p{}</style><p>Hi&nbsp;Ana,</p><div>Pay &amp; hours<br>Friday</div>")).toBe("Hi Ana,\nPay & hours\nFriday");
  });
});

describe("isAutoReply", () => {
  it("spots out-of-office and bounces, not normal mail", () => {
    expect(isAutoReply({ "Auto-Submitted": "auto-replied" }, "a@b.com")).toBe(true);
    expect(isAutoReply({ Precedence: "auto_reply" }, "a@b.com")).toBe(true);
    expect(isAutoReply({ "X-Autoreply": "yes" }, "a@b.com")).toBe(true);
    expect(isAutoReply({}, "MAILER-DAEMON@mx.google.com")).toBe(true);
    expect(isAutoReply({ "Auto-Submitted": "no" }, "a@b.com")).toBe(false);
    expect(isAutoReply(null, "ana@gmail.com")).toBe(false);
  });
});

import { jobCodesInText, jobQuestionPrefix, messagesToMove } from "@/lib/messages/threads";

describe("job code in a question (John 12/18)", () => {
  it("reads the bracketed code from the crew page's subject or text", () => {
    expect(jobCodesInText("Re: Question about WWE Houston (K7QM2X)")).toEqual(["K7QM2X"]);
    expect(jobCodesInText("Question about TEST (tstjob): what time?")).toEqual([]);
    expect(jobCodesInText("Question about TEST (TSTJOB): what time?")).toEqual(["TSTJOB"]);
    expect(jobCodesInText("no code here (maybe)")).toEqual([]);
    expect(jobCodesInText(null)).toEqual([]);
  });
  it("builds the pre-filled line", () => {
    expect(jobQuestionPrefix("WWE Houston", "k7qm2x")).toBe("Question about WWE Houston (K7QM2X)");
    expect(jobQuestionPrefix(null, "K7QM2X")).toBe("Question about the job (K7QM2X)");
  });
});

describe("messages that follow a conversation to a job picked by hand", () => {
  const row = (id: string, job: string | null, day: string, batch: string | null = null) =>
    ({ id, job_request_id: job, created_at: `2026-12-${day}T12:00:00Z`, batch_id: batch });
  it("moves a whole voicemail or email, but never a crew send", () => {
    expect(messagesToMove([row("a", null, "17"), row("b", "j1", "01"), row("c", "j1", "17", "b1")], "email", "j1")).toEqual(["a", "b"]);
    expect(messagesToMove([row("a", null, "17")], "voice", null)).toEqual(["a"]);
  });
  it("moves only a text conversation's last 7 days on no job or the old job", () => {
    const rows = [row("new", null, "17"), row("old-job", "j1", "16"), row("other-job", "j2", "16"), row("crew", "j1", "16", "b1"), row("stale", null, "05")];
    expect(messagesToMove(rows, "sms", "j1")).toEqual(["new", "old-job"]);
    expect(messagesToMove([], "sms", null)).toEqual([]);
  });
});
