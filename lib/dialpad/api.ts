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
