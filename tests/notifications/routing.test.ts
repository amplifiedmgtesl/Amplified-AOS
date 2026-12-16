import { describe, expect, it } from "vitest";
import { formatFrom, isProductionEnv, routeEmail } from "@/lib/notifications/routing";

describe("routeEmail", () => {
  it("lets Resend's test addresses through on the test system, nothing else", () => {
    expect(routeEmail({ to: "bounced@resend.dev", cc: ["boss@x.com"], isProduction: false, testAddress: "me@x.com" }).deliverTo).toBe("bounced@resend.dev");
    expect(routeEmail({ to: "crew@resend.dev.evil.com", isProduction: false, testAddress: "me@x.com" }).deliverTo).toBe("me@x.com");
  });

  it("production delivers to the real address with copies", () => {
    expect(routeEmail({ to: "crew@x.com", cc: ["boss@x.com"], isProduction: true, testAddress: "me@x.com" }))
      .toEqual({ deliverTo: "crew@x.com", cc: ["boss@x.com"], redirectedTo: null, withheldCc: [] });
  });

  it("test system redirects to the test address and holds copies back", () => {
    expect(routeEmail({ to: "crew@x.com", cc: ["boss@x.com"], isProduction: false, testAddress: "me@x.com" }))
      .toEqual({ deliverTo: "me@x.com", cc: [], redirectedTo: "me@x.com", withheldCc: ["boss@x.com"] });
  });

  it("test system sending to yourself is not a redirect", () => {
    expect(routeEmail({ to: "Me@x.com", isProduction: false, testAddress: "me@x.com" }).redirectedTo).toBeNull();
  });

  it("test system with no test address sends nothing", () => {
    expect(routeEmail({ to: "crew@x.com", isProduction: false, testAddress: "" }).deliverTo).toBeNull();
  });

  it("only VERCEL_ENV=production counts as production", () => {
    expect(isProductionEnv({ VERCEL_ENV: "production" })).toBe(true);
    expect(isProductionEnv({ VERCEL_ENV: "preview" })).toBe(false);
    expect(isProductionEnv({ NODE_ENV: "production" })).toBe(false);
  });
});

describe("formatFrom", () => {
  it("adds the display name", () => {
    expect(formatFrom("Amplified Jobs", "jobs@amplified-aos.com")).toBe("Amplified Jobs <jobs@amplified-aos.com>");
    expect(formatFrom("", "jobs@amplified-aos.com")).toBe("jobs@amplified-aos.com");
    expect(formatFrom('Bad "<x>', "a@b.c")).toBe("Bad x <a@b.c>");
  });
});
