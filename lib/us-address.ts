// US states and ZIPs as people type them (backlog #129, 2026-12-02).
//
// Pure. Applicants type "Texas" as often as "TX"; AOS and Paychex both need
// the 2-letter code. Anything that isn't clearly a state comes back "" and is
// flagged on Onboarding, never guessed.

const NAMES = new Map(Object.entries({
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", "district of columbia": "DC", "washington dc": "DC", florida: "FL",
  georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS",
  kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI",
  minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC",
  "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "puerto rico": "PR",
  "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX",
  utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI",
  wyoming: "WY",
}));
const CODES = new Set(NAMES.values());

/** "Texas", "TEXAS ", "tx", "N.C." → the 2-letter code, or "". */
export function stateCode(raw: string | null | undefined): string {
  const s = (raw ?? "").replace(/[.,]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const code = s.replace(" ", "").toUpperCase();
  return CODES.has(code) ? code : NAMES.get(s) ?? "";
}

/** "77025", "77025-1234", "770251234" → "77025", or "". */
export function zip5(raw: string | null | undefined): string {
  return (raw ?? "").trim().match(/^(\d{5})(?:[-\s]?\d{4})?$/)?.[1] ?? "";
}

export type AddressPart = "street" | "city" | "state" | "zip";

/** What's missing before Paychex can take it as a mailing address. */
export function addressGaps(a: { street?: string | null; city?: string | null; state?: string | null; zip?: string | null }): AddressPart[] {
  const out: AddressPart[] = [];
  if (!(a.street ?? "").trim()) out.push("street");
  if (!(a.city ?? "").trim()) out.push("city");
  if (!stateCode(a.state)) out.push("state");
  if (!zip5(a.zip)) out.push("zip");
  return out;
}

/** "No address", "Address has no state", or "" when it's complete. */
export function addressGapLabel(gaps: AddressPart[] | undefined): string {
  if (!gaps?.length) return "";
  return gaps.length === 4 ? "No address" : `Address has no ${gaps.join(" or ")}`;
}
