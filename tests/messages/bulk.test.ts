import { describe, expect, it } from "vitest";
import { batchesOf, bulkChannelLabel, bulkCountLabel, groupBulk, type BulkLogRow } from "@/lib/messages/bulk";

const row = (o: Partial<BulkLogRow>): BulkLogRow => ({
  id: Math.random().toString(36), job_request_id: "j1", category: "invite", batch_id: "b1", channel: "sms",
  employee_key: "a", to_address: null, created_at: "2026-12-18T10:00:00Z", ...o,
});

describe("groupBulk", () => {
  it("combines every send of a kind on a job into one line, newest first", () => {
    const g = groupBulk([
      row({ employee_key: "a" }),
      row({ employee_key: "a", channel: "email" }),
      row({ employee_key: "b", batch_id: "b2", created_at: "2026-12-18T12:00:00Z", status: "failed" }),
      row({ category: "booked", batch_id: "b3", created_at: "2026-12-18T11:00:00Z" }),
      row({ category: null }),
      row({ batch_id: null }),
    ]);
    expect(g.map((x) => x.category)).toEqual(["invite", "booked"]);
    expect(g[0]).toMatchObject({ sends: 2, people: 2, texts: 2, emails: 1, failed: 1, lastAt: "2026-12-18T12:00:00Z" });
    expect(bulkCountLabel(g[0])).toBe("2 sends · 2 people");
    expect(bulkCountLabel({ sends: 1, people: 1 })).toBe("1 send · 1 person");
  });
  it("counts people not in AOS by their address", () => {
    const g = groupBulk([row({ employee_key: null, to_address: "(614) 555-0100" }), row({ employee_key: null, to_address: "(614) 555-0100", channel: "email" })]);
    expect(g[0].people).toBe(1);
  });
});

describe("batchesOf", () => {
  it("splits a line into its sends, newest first", () => {
    const b = batchesOf([row({ batch_id: "b1" }), row({ batch_id: "b2", created_at: "2026-12-18T12:00:00Z" }), row({ batch_id: "b1", created_at: "2026-12-18T10:01:00Z" })]);
    expect(b.map((x) => x.batchId)).toEqual(["b2", "b1"]);
    expect(b[1].rows).toHaveLength(2);
  });
});

describe("bulkChannelLabel", () => {
  it("counts each channel, singular for one", () => {
    expect(bulkChannelLabel({ texts: 1, emails: 0, failed: 0 })).toBe("1 text");
    expect(bulkChannelLabel({ texts: 3, emails: 1, failed: 2 })).toBe("3 texts · 1 email · 2 failed");
  });
});
