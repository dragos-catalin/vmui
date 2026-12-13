import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/notify/i18n", () => ({ msg: (k: string) => k }));

const { bindingFor, VITALS_PLATFORMS, VATRA_APP_PLATFORMS } = await import("./pairing");

describe("bindingFor: who a newly approved device acts as", () => {
  it("binds to the approver whenever the approval carries an identity, and the platform rule never overrides it", () => {
    // even an appliance (which the platform rule leaves unbound) binds to the member who approved it
    expect(bindingFor("appliance:esp32", "member-1", "owner-1")).toBe("member-1");
    expect(bindingFor("vatra-tv", "member-1", "owner-1")).toBe("member-1");
    expect(bindingFor("android", "member-1", "owner-1")).toBe("member-1");
  });

  it("binds a Vatra app approved through the shared house token to the owner (measured defect, 2026-12-13)", () => {
    for (const p of ["vatra-tv", "vatra-android", "vatra-wear", "vatra-watchos", "vatra-ios"]) {
      expect(bindingFor(p, null, "owner-1")).toBe("owner-1");
    }
  });

  it("binds the legacy `android` platform (the Galaxy S25 row) to the owner too", () => {
    expect(bindingFor("android", null, "owner-1")).toBe("owner-1");
  });

  it("still binds a Vitals app approved through the shared token to the owner (S23-14)", () => {
    for (const p of ["vitals-desktop", "vitals-ios", "vitals-android"]) {
      expect(bindingFor(p, null, "owner-1")).toBe("owner-1");
    }
  });

  it("leaves an appliance unbound when the approval has no identity (the security invariant)", () => {
    expect(bindingFor("appliance:esp32", null, "owner-1")).toBeNull();
    expect(bindingFor("appliance:nesthub", null, "owner-1")).toBeNull();
  });

  it("leaves any other platform unbound when the approval has no identity", () => {
    expect(bindingFor("esp32", null, "owner-1")).toBeNull();
    expect(bindingFor("windows", null, "owner-1")).toBeNull();
  });

  it("leaves an app unbound when there is no owner to bind to", () => {
    expect(bindingFor("vatra-tv", null, null)).toBeNull();
    expect(bindingFor("vitals-ios", null, null)).toBeNull();
  });

  it("keeps neither set carrying an appliance platform (the property the security note rests on)", () => {
    for (const p of [...VITALS_PLATFORMS, ...VATRA_APP_PLATFORMS]) expect(p.startsWith("appliance:")).toBe(false);
  });
});
