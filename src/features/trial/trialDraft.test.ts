import "fake-indexeddb/auto";
import { File as NativeFile, Blob as NativeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTrialDraft, loadTrialDraft, saveTrialDraft, trialDraftLifetimeMs, validateTrialFile } from "./trialDraft";

beforeEach(async () => {
  vi.stubGlobal("File", NativeFile);
  vi.stubGlobal("Blob", NativeBlob);
  await clearTrialDraft();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const fixture = () => ({
  title: "Наш момент",
  markerFile: new File(["photo"], "photo.jpg", { type: "image/jpeg" }),
  videoFile: new File(["video"], "video.mp4", { type: "video/mp4" }),
  edits: {},
});

describe("trial draft retention across registration", () => {
  it("stores media bytes and names, not temporary object URLs", async () => {
    await saveTrialDraft(fixture());
    const saved = await loadTrialDraft();
    expect(saved?.title).toBe("Наш момент");
    expect(saved?.markerFile?.name).toBe("photo.jpg");
    expect(await saved?.markerFile?.text()).toBe("photo");
    expect(await saved?.videoFile?.text()).toBe("video");
  });
  it("isolates a claimed draft from another account and signed-out visitors", async () => {
    await saveTrialDraft({ ...fixture(), ownerUserId: "owner-a" });
    expect(await loadTrialDraft("owner-b")).toBeNull();
    expect(await loadTrialDraft()).toBeNull();
    expect((await loadTrialDraft("owner-a"))?.videoFile?.name).toBe("video.mp4");
  });
  it("expires device copies after seven days", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T12:00:00Z"));
    await saveTrialDraft(fixture());
    vi.setSystemTime(Date.now() + trialDraftLifetimeMs + 1);
    expect(await loadTrialDraft()).toBeNull();
    expect(await loadTrialDraft()).toBeNull();
  });
  it("deletes the draft after publication", async () => {
    await saveTrialDraft(fixture());
    await clearTrialDraft();
    expect(await loadTrialDraft()).toBeNull();
  });
  it("rejects wrong media and oversized video before persistence", async () => {
    expect(() => validateTrialFile(new File(["photo"], "photo.jpg", { type: "image/jpeg" }), "video")).toThrow(
      "видеофайл",
    );
    const huge = new File([new Uint8Array(15 * 1024 * 1024 + 1)], "large.mp4", { type: "video/mp4" });
    await expect(saveTrialDraft({ ...fixture(), videoFile: huge })).rejects.toThrow("15 МБ");
    expect(await loadTrialDraft()).toBeNull();
  });
});
