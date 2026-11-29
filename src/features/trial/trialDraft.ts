import { matchesMediaPickerKind, markerMaxBytes } from "../media/mediaValidation";
import { parseCrop, parseVideoEdits, type PairEdits } from "../media/mediaEdits";

const DATABASE = "khanzama-trial-draft-v1";
const STORE = "draft";
const KEY = "current";
export const trialVideoMaxBytes = 15 * 1024 * 1024;
export const trialDraftLifetimeMs = 7 * 24 * 60 * 60 * 1000;
export type TrialDraft = {
  title: string;
  markerFile?: File;
  videoFile?: File;
  edits: PairEdits;
  ownerUserId?: string;
};
type StoredFile = { blob: Blob; name: string; type: string; lastModified: number };
type StoredDraft = {
  version: 1;
  savedAt: number;
  title: string;
  marker?: StoredFile;
  video?: StoredFile;
  edits: PairEdits;
  ownerUserId?: string;
};

export function validateTrialFile(file: File, kind: "marker" | "video") {
  if (!matchesMediaPickerKind(file, kind))
    throw new Error(kind === "marker" ? "Выберите фотографию." : "Выберите видеофайл.");
  if (!file.size) throw new Error("Этот файл пуст. Выберите другой.");
  const limit = kind === "marker" ? markerMaxBytes : trialVideoMaxBytes;
  if (file.size > limit)
    throw new Error(kind === "marker" ? "Выберите фото размером до 25 МБ." : "Выберите видео размером до 15 МБ.");
}
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("Сохранение файлов на этом устройстве недоступно."));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Закройте другую вкладку с пробной работой и повторите."));
  });
}
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    tx.oncomplete = () => {
      database.close();
      resolve(request.result);
    };
    tx.onabort = tx.onerror = () => {
      database.close();
      reject(tx.error ?? new Error("Не удалось сохранить файлы на устройстве."));
    };
  });
}
function pack(file?: File): StoredFile | undefined {
  return file ? { blob: file, name: file.name, type: file.type, lastModified: file.lastModified } : undefined;
}
function unpack(stored?: StoredFile): File | undefined {
  return stored
    ? new File([stored.blob], stored.name, { type: stored.type, lastModified: stored.lastModified })
    : undefined;
}
function safeEdits(edits: PairEdits): PairEdits {
  return {
    markerCrop: edits?.markerCrop ? parseCrop(edits.markerCrop) : undefined,
    video: edits?.video ? parseVideoEdits(edits.video, Number.MAX_SAFE_INTEGER) : undefined,
  };
}
export async function saveTrialDraft(draft: TrialDraft) {
  if (draft.markerFile) validateTrialFile(draft.markerFile, "marker");
  if (draft.videoFile) validateTrialFile(draft.videoFile, "video");
  const value: StoredDraft = {
    version: 1,
    savedAt: Date.now(),
    title: draft.title.slice(0, 160),
    marker: pack(draft.markerFile),
    video: pack(draft.videoFile),
    edits: safeEdits(draft.edits),
    ownerUserId: draft.ownerUserId,
  };
  await transaction("readwrite", (store) => store.put(value, KEY));
}
export async function loadTrialDraft(userId?: string): Promise<TrialDraft | null> {
  const stored = await transaction<StoredDraft | undefined>("readonly", (store) => store.get(KEY));
  if (!stored) return null;
  if (stored.version !== 1 || !Number.isFinite(stored.savedAt) || Date.now() - stored.savedAt > trialDraftLifetimeMs) {
    await clearTrialDraft();
    return null;
  }
  // A later account on a shared device must never inherit somebody else's files.
  if (stored.ownerUserId && stored.ownerUserId !== userId) return null;
  const result: TrialDraft = {
    title: stored.title,
    markerFile: unpack(stored.marker),
    videoFile: unpack(stored.video),
    edits: safeEdits(stored.edits),
    ownerUserId: stored.ownerUserId,
  };
  if (result.markerFile) validateTrialFile(result.markerFile, "marker");
  if (result.videoFile) validateTrialFile(result.videoFile, "video");
  return result;
}
export async function clearTrialDraft() {
  await transaction("readwrite", (store) => store.delete(KEY));
}
