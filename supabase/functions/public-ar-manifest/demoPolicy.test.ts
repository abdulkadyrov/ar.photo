import { describe, expect, it } from "vitest";
import { demoManifestPolicy } from "./demoPolicy";
const now = Date.parse("2026-11-29T10:00:00Z");
describe("demo public media policy", () => {
  it("does not add branding or shorten existing paid works", () => {
    expect(demoManifestPolicy({}, now)).toEqual({ expired: false, ttl: 300, demo: undefined });
  });
  it("never signs media beyond the trial deadline", () => {
    const result = demoManifestPolicy({ isDemo: true, expiresAt: "2026-11-29T10:00:23Z" }, now);
    expect(result.ttl).toBe(23);
    expect(result.expired).toBe(false);
    expect(result.demo?.expiresAt).toBe("2026-11-29T10:00:23Z");
  });
  it("denies expired and malformed trials", () => {
    expect(demoManifestPolicy({ isDemo: true, expiresAt: "2026-11-29T10:00:00Z" }, now).expired).toBe(true);
    expect(() => demoManifestPolicy({ isDemo: true, expiresAt: null }, now)).toThrow();
  });
});
