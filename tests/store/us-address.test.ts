import { describe, it, expect } from "vitest";
import { addressGapLabel, addressGaps, stateCode, zip5 } from "@/lib/us-address";
import { US_STATES } from "@/lib/constants";
import { decide, parseWebhook } from "@/lib/jotform/application";
import { mailingAddress } from "@/lib/paychex/fill";

describe("stateCode", () => {
  it("takes codes and full names however they're typed", () => {
    for (const s of ["TX", "tx", " Tx. ", "Texas", "TEXAS", "texas "]) expect(stateCode(s)).toBe("TX");
    expect(stateCode("N.C.")).toBe("NC");
    expect(stateCode("North  Carolina")).toBe("NC");
    expect(stateCode("West Virginia")).toBe("WV");
    expect(stateCode("D.C.")).toBe("DC");
  });
  it("never guesses", () => {
    for (const s of ["", null, undefined, "Texad", "Houston", "ZZ", "constructor"]) expect(stateCode(s)).toBe("");
  });
  it("every state in the dropdown is known", () => {
    for (const s of US_STATES) expect(stateCode(s)).toBe(s);
  });
});

describe("zip5", () => {
  it("keeps the first five of a ZIP+4, nothing else", () => {
    expect(["77025", "77025-1234", "770251234", "77025 1234"].map(zip5)).toEqual(["77025", "77025", "77025", "77025"]);
    expect(["", "7702", "770251", "TX", "77025 Main St"].map(zip5)).toEqual(["", "", "", "", ""]);
  });
});

describe("addressGaps", () => {
  it("names what's missing", () => {
    const a = { street: "1 Main", city: "Austin", state: "TX", zip: "78758" };
    expect(addressGaps(a)).toEqual([]);
    expect(addressGapLabel(addressGaps(a))).toBe("");
    expect(addressGapLabel(addressGaps({ ...a, state: null }))).toBe("Address has no state");
    expect(addressGapLabel(addressGaps({ ...a, state: "", zip: "" }))).toBe("Address has no state or zip");
    expect(addressGapLabel(addressGaps({}))).toBe("No address");
  });
});

// The case Connor reported 2026-12-02, with made-up contact details.
describe("application with the state spelled out", () => {
  const raw = (state: string, postal: string) => ({
    q2_fullName: { first: "Pat", last: "Rivera" }, q3_email1: "pat@example.com", q4_phone: { full: "(512) 555-0101" },
    q5_address3: { addr_line1: "100 Main St", addr_line2: "", city: "Austin", state, postal, country: "" },
  });
  it("reaches AOS and Paychex complete", () => {
    const w = decide(parseWebhook(raw("Texas", "78758-1234"), "1", "2026-12-02"), []).write as Record<string, string>;
    expect(w).toMatchObject({ address: "100 Main St", city: "Austin", state_code: "TX", state: "TX", zip: "78758" });
    expect(mailingAddress({ phone: "", street: w.address, city: w.city, stateCode: w.state_code, zip: w.zip, hireDate: null }))
      .toMatchObject({ countrySubdivisionCode: "TX", postalCode: "78758" });
  });
  it("a state we can't read is left blank but kept in the application's address", () => {
    const a = parseWebhook(raw("Texad", "78758"), "1", "2026-12-02");
    const w = decide(a, []).write!;
    expect(w).not.toHaveProperty("state_code");
    expect(a.address.text).toBe("100 Main St, Austin, Texad, 78758");
  });
});
