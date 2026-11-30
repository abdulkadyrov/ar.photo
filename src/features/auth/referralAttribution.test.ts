import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureReferral, clearReferral, readReferralCode } from "./referralAttribution";

describe("referral attribution", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });
  it("keeps the first code across navigation until its 30-day expiry", () => {
    captureReferral("?ref=First_Blogger", 1000);
    captureReferral("?ref=second", 2000);
    expect(readReferralCode(2000)).toBe("first_blogger");
    const later = 1000 + 30 * 86400000;
    expect(readReferralCode(later)).toBeNull();
    captureReferral("?ref=second", later);
    expect(readReferralCode(later)).toBe("second");
  });
  it("rejects malformed codes and corrupt or future-dated storage", () => {
    for (const ref of ["a", "<script>", "a".repeat(41), "https://evil.test"])
      captureReferral(`?ref=${encodeURIComponent(ref)}`, 1000);
    expect(readReferralCode(1000)).toBeNull();
    window.localStorage.setItem("khanzama-referral-v1", JSON.stringify({ code: "valid", capturedAt: 9999 }));
    expect(readReferralCode(1000)).toBeNull();
    window.localStorage.setItem("khanzama-referral-v1", "broken");
    expect(readReferralCode()).toBeNull();
  });
  it("does not break registration if storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => captureReferral("?ref=blogger")).not.toThrow();
    expect(readReferralCode()).toBeNull();
  });
  it("clears attribution after registration", () => {
    captureReferral("?ref=blogger");
    clearReferral();
    expect(readReferralCode()).toBeNull();
  });
});
