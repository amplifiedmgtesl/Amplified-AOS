import { describe, expect, it } from "vitest";
import { fillTemplate, leftoverBrackets, textToHtml, isKnownFillIn } from "@/lib/messages/fill";
import { buildValues, dateSpan, dayAndDate } from "@/lib/messages/values";

describe("fillTemplate", () => {
  it("replaces fill-ins, ignoring case and extra spaces", () => {
    const r = fillTemplate({ subject: "Hi [First  Name]", body: "Job: [job]" }, { "first name": "Ana", job: "WWE" });
    expect(r.subject).toBe("Hi Ana");
    expect(r.text).toBe("Job: WWE");
    expect(r.ok).toBe(true);
  });

  it("drops a body line whose optional fill-in is empty", () => {
    const r = fillTemplate(
      { subject: "s", body: "You're on [job].\n[venue address]\nThanks" },
      { job: "WWE", "venue address": "" },
    );
    expect(r.text).toBe("You're on WWE.\nThanks");
    expect(r.ok).toBe(true);
  });

  it("keeps a required fill-in in brackets and blocks sending", () => {
    const r = fillTemplate({ subject: "Paid: [pay date!]", body: "Paid for [pay date!]." }, {});
    expect(r.subject).toBe("Paid: [pay date!]");
    expect(r.text).toBe("Paid for [pay date!].");
    expect(r.missing).toEqual(["pay date"]);
    expect(r.ok).toBe(false);
  });

  it("flags an unknown bracket (typo) and blocks sending", () => {
    const r = fillTemplate({ subject: "s", body: "Hi [frist name]" }, { "first name": "Ana" });
    expect(r.unknown).toEqual(["frist name"]);
    expect(r.ok).toBe(false);
    expect(leftoverBrackets(r.text)).toEqual(["[frist name]"]);
  });

  it("an empty fill-in in the subject blocks sending", () => {
    const r = fillTemplate({ subject: "[job]: your schedule", body: "x" }, {});
    expect(r.subject).toBe("[job]: your schedule");
    expect(r.missing).toEqual(["job"]);
    expect(r.ok).toBe(false);
  });

  it("a filled subject fill-in is fine", () => {
    const r = fillTemplate({ subject: "[job]: your schedule", body: "x" }, { job: "WWE" });
    expect(r.subject).toBe("WWE: your schedule");
    expect(r.ok).toBe(true);
  });

  it("expands [items] to one line per item", () => {
    const r = fillTemplate(
      { subject: "s", body: "Your days:\n[items]\nBye", itemLine: "[day] [date] [start]–[end] [position]" },
      {},
      [
        { day: "Sat", date: "11/28", start: "7:30 AM", end: "5:00 PM", position: "Stagehand" },
        { day: "Sun", date: "11/29", start: "8:00 AM", end: "1:00 PM", position: "" },
      ],
    );
    expect(r.text).toBe("Your days:\nSat 11/28 7:30 AM–5:00 PM Stagehand\nSun 11/29 8:00 AM–1:00 PM\nBye");
  });

  it("item lines can use the template's other values", () => {
    const r = fillTemplate({ subject: "s", body: "[items]", itemLine: "[job]: [date]" }, { job: "WWE" }, [{ date: "11/28" }]);
    expect(r.text).toBe("WWE: 11/28");
  });

  it("drops the [items] line when there are no items; [items!] blocks", () => {
    expect(fillTemplate({ subject: "s", body: "A\n[items]\nB", itemLine: "[date]" }, {}).text).toBe("A\nB");
    const r = fillTemplate({ subject: "s", body: "A\n[items!]\nB", itemLine: "[date]" }, {});
    expect(r.missing).toEqual(["items"]);
    expect(r.ok).toBe(false);
  });

  it("collapses blank lines left by dropped lines", () => {
    const r = fillTemplate({ subject: "s", body: "\nHi\n\n[venue]\n\nBye\n\n" }, {});
    expect(r.text).toBe("Hi\n\nBye");
  });

  it("knows the documented fill-ins", () => {
    expect(isKnownFillIn("Pay Date")).toBe(true);
    expect(isKnownFillIn("ssn")).toBe(false);
  });
});

describe("textToHtml", () => {
  it("escapes, keeps paragraphs and line breaks, links URLs", () => {
    const h = textToHtml("A <b> & c\nnext\n\nSee https://example.com/x.");
    expect(h).toContain("A &lt;b&gt; &amp; c<br>next");
    expect(h).toContain('<a href="https://example.com/x">https://example.com/x</a>.');
    expect(h.match(/<p /g)?.length).toBe(2);
  });
});

describe("buildValues", () => {
  it("prefers the preferred name and builds shift lines", () => {
    const { values, items } = buildValues({
      person: { first_name: "Angel", preferred_name: "Angie", last_name: "M", full_name: "Angel M" },
      job: { event_name: "WWE", venue: "Nationwide Arena", venue_address: "200 W Nationwide Blvd", city: "Columbus", state: "OH", venue_zip: "43215" },
      shifts: [
        { event_date: "2026-11-29", start_time: "08:00", end_time: "13:00", position: "Stagehand" },
        { event_date: "2026-11-28", call_time: "07:00", start_time: "07:30", end_time: "17:00", planned_in: "06:00", planned_out: "16:00", position: "Rigger" },
      ],
      pay: { payDate: "2026-12-18" },
    });
    expect(values["first name"]).toBe("Angie");
    expect(values["venue address"]).toBe("200 W Nationwide Blvd, Columbus, OH 43215");
    expect(values.dates).toBe("11/28–11/29");
    expect(values["pay date"]).toBe("Fri 12/18");
    expect(values["total hours"]).toBe("15");
    expect(items[0]).toMatchObject({ day: "Sat", date: "11/28", "call time": "7:00 AM", start: "6:00 AM", end: "4:00 PM", position: "Rigger", hours: "10" });
    expect(items[1]).toMatchObject({ day: "Sun", hours: "5" });
  });

  it("uses given hours over planned times, and pay total over the sum", () => {
    const { values, items } = buildValues({
      shifts: [{ event_date: "2026-11-28", start_time: "07:00", end_time: "17:00", hours: 9.5 }],
      pay: { totalHours: 33.5 },
    });
    expect(items[0].hours).toBe("9.5");
    expect(values["total hours"]).toBe("33.5");
  });
});

describe("date helpers", () => {
  it("spans consecutive dates, lists others", () => {
    expect(dateSpan(["2026-11-30", "2026-11-28", "2026-11-29"])).toBe("11/28–11/30");
    expect(dateSpan(["2026-11-28", "2026-12-02"])).toBe("11/28, 12/2");
    expect(dateSpan([])).toBe("");
    expect(dayAndDate("2026-12-18")).toBe("Fri 12/18");
  });
});
