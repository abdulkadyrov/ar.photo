import { describe, expect, it } from "vitest";
import { authLink, authReturnTo } from "./authReturnTo";
describe("authentication return destination", () => {
  it("preserves the trial route across registration and login", () => {
    expect(authReturnTo("?next=%2Ftry")).toBe("/try");
    expect(authReturnTo("", { from: "/analytics" })).toBe("/analytics");
    expect(authReturnTo("", { from: "/media" })).toBe("/media");
    expect(authLink("/register", "/try")).toBe("/register?next=%2Ftry");
    expect(authReturnTo("", { from: "/items/abc?edit=1" })).toBe("/items/abc?edit=1");
  });
  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/try\n", "/tryevil"])(
    "rejects unsafe destination %s",
    (path) => {
      expect(authReturnTo(`?next=${encodeURIComponent(path)}`)).toBe("/dashboard");
    },
  );
});
