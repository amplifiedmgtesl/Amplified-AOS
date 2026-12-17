/**
 * lib/dialpad/api.ts
 *
 * Calls to Dialpad's API (DIALPAD_API_KEY; scopes: default, Recordings
 * export, Message content export). Server only.
 */

import "server-only";

const DIALPAD_API = "https://dialpad.com/api/v2";

async function dialpad(path: string, init: RequestInit = {}): Promise<any> {
  const key = process.env.DIALPAD_API_KEY;
  if (!key) throw new Error("DIALPAD_API_KEY missing");
  const res = await fetch(`${DIALPAD_API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Dialpad ${res.status}: ${detail.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * A playable address for a voicemail, so office users can listen without a
 * Dialpad login. Dialpad makes a share link for the recording, which
 * forwards to the audio file at an address that expires after a few minutes.
 * The share link itself is long and random; AOS never shows it.
 */
export async function voicemailAudioUrl(callId: string): Promise<string> {
  const call = await dialpad(`/call/${encodeURIComponent(callId)}`);
  const recordingId = call?.voicemail_recording_id;
  if (!recordingId) throw new Error("No recording for this voicemail yet");
  const share = await dialpad("/recordingsharelink", {
    method: "POST",
    body: JSON.stringify({ recording_id: recordingId, recording_type: "voicemail", privacy: "public" }),
  });
  const link: string | undefined = share?.access_link;
  if (!link) throw new Error("Dialpad didn't return a link");
  const res = await fetch(link, { redirect: "manual", cache: "no-store" });
  return res.headers.get("location") || link;
}

/**
 * Send one text. From the Crew department when DIALPAD_SENDER_GROUP_ID is set
 * (the plan), else from the user DIALPAD_SENDER_USER_ID. Returns Dialpad's
 * message id, which its delivery events carry.
 */
export async function sendDialpadSms(toE164: string, text: string): Promise<string> {
  const group = process.env.DIALPAD_SENDER_GROUP_ID;
  const user = process.env.DIALPAD_SENDER_USER_ID;
  if (!group && !user) throw new Error("No Dialpad sender set (DIALPAD_SENDER_GROUP_ID or DIALPAD_SENDER_USER_ID)");
  const body: Record<string, unknown> = { to_numbers: [toE164], text, infer_country_code: false };
  if (group) {
    body.sender_group_id = group;
    body.sender_group_type = process.env.DIALPAD_SENDER_GROUP_TYPE || "department";
  } else {
    body.user_id = user;
  }
  const r = await dialpad("/sms", { method: "POST", body: JSON.stringify(body) });
  return String(r?.id ?? "");
}

/** Numbers that replied STOP (and haven't texted START since), as 10-digit keys. */
export async function optedOutNumbers(): Promise<Set<string>> {
  const company = process.env.DIALPAD_COMPANY_ID;
  if (!company) return new Set();
  const out = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const q = new URLSearchParams({ opt_out_state: "opted_out", limit: "500" });
    if (cursor) q.set("cursor", cursor);
    const r = await dialpad(`/company/${encodeURIComponent(company)}/smsoptout?${q}`);
    for (const item of r?.items ?? []) {
      const d = String(item?.contact_phone ?? item?.phone_number ?? item?.number ?? "").replace(/\D/g, "");
      if (d.length >= 10) out.add(d.slice(-10));
    }
    cursor = r?.cursor;
    if (!cursor) break;
  }
  return out;
}
