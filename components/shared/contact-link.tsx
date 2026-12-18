"use client";

/**
 * Clickable phone numbers and email addresses.
 * - Phone: a tel: link. On a phone it dials; on a computer it opens the
 *   calling app (Dialpad, when it's set as the computer's calling app).
 * - Email: opens New email with the address filled in.
 * - Text: office users get New text in AOS (from the Crew number); crew
 *   leaders, who don't use Messages, get their own phone's texting app.
 */

import { useRouter } from "next/navigation";
import { useAppPaths } from "@/lib/nav/paths";

export function PhoneLink({ phone, children }: { phone: string | null | undefined; children?: React.ReactNode }) {
  const p = (phone ?? "").trim();
  if (!p) return <>{children ?? null}</>;
  const digits = p.replace(/[^\d+]/g, "");
  const tel = digits.startsWith("+") ? digits : digits.length === 10 ? `+1${digits}` : digits;
  return (
    <a href={`tel:${tel}`} title={`Call ${p}`} onClick={(e) => e.stopPropagation()}>
      {children ?? p}
    </a>
  );
}

export function EmailLink({ email, children }: { email: string | null | undefined; children?: React.ReactNode }) {
  const router = useRouter();
  const paths = useAppPaths();
  const a = (email ?? "").trim();
  if (!a) return <>{children ?? null}</>;
  return (
    <a
      href={paths.newMessage()}
      title={`Email ${a} from jobs@amplified-aos.com`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          sessionStorage.setItem("aos.compose.prefill", JSON.stringify({ to: a }));
        } catch { /* storage unavailable: New email opens empty */ }
        router.push(paths.newMessage());
      }}
    >
      {children ?? a}
    </a>
  );
}

/** A phone number or an email address (or a comma list of them), each clickable. */
export function ContactLink({ value }: { value: string | null | undefined }) {
  const parts = (value ?? "").split(/,\s*/).map((v) => v.trim()).filter(Boolean);
  return (
    <>
      {parts.map((v, i) => (
        <span key={i}>
          {i > 0 && ", "}
          {v.includes("@") ? <EmailLink email={v} /> : <PhoneLink phone={v} />}
        </span>
      ))}
    </>
  );
}

/**
 * "💬 Text": New text in AOS for this person (office), or the phone's own
 * texting app (crew leaders: smsApp).
 */
export function TextLink({ phone, employeeKey, smsApp, children }: { phone: string | null | undefined; employeeKey?: string | null; smsApp?: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const paths = useAppPaths();
  const p = (phone ?? "").trim();
  const digits = p.replace(/\D/g, "").slice(-10);
  if (digits.length !== 10) return null;
  if (smsApp) {
    return <a href={`sms:+1${digits}`} title={`Text ${p} from your phone`} onClick={(e) => e.stopPropagation()}>{children ?? "💬 Text"}</a>;
  }
  return (
    <a
      href={paths.newMessage("mode=text")}
      title={`Text ${p} from the Crew number`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (employeeKey) { router.push(paths.newMessage(`mode=text&employee=${encodeURIComponent(employeeKey)}`)); return; }
        try { sessionStorage.setItem("aos.compose.prefill", JSON.stringify({ to: digits })); } catch { /* opens empty */ }
        router.push(paths.newMessage("mode=text"));
      }}
    >
      {children ?? "💬 Text"}
    </a>
  );
}
