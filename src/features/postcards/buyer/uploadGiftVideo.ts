import {
  PostcardBuyerApi,
  PostcardBuyerError,
  uploadSignedBlob,
  type BuyerUpload,
  type BuyerMode,
  type BuyerVideoMetadata,
} from "./postcardBuyerApi";
import { readPendingUploadId, rememberPendingUploadId, clearPendingUploadId } from "./postcardBuyerAccess";

export type PendingUpload = { inputKey: string; requestId: string; registration?: BuyerUpload; uploaded: boolean };
export async function uploadGiftVideo(
  api: PostcardBuyerApi,
  publicToken: string,
  editToken: string,
  mode: BuyerMode,
  picked: { file: File; metadata: BuyerVideoMetadata },
  inputKey: string,
  state: { current: PendingUpload | null },
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  let pending = state.current;
  if (!pending || pending.inputKey !== inputKey) {
    pending = {
      inputKey,
      requestId: readPendingUploadId(publicToken, inputKey) ?? crypto.randomUUID(),
      uploaded: false,
    };
    state.current = pending;
    rememberPendingUploadId(publicToken, inputKey, pending.requestId);
  }
  try {
    if (!pending.uploaded) {
      pending.registration = await api.upload(publicToken, editToken, pending.requestId, mode, picked.metadata, signal);
      progress(0);
      await uploadSignedBlob(
        pending.registration.video.signedUrl,
        new Blob([picked.file], { type: picked.metadata.mimeType }),
        progress,
        signal,
        pending.registration.video.headers,
      );
      pending.uploaded = true;
    }
    if (!pending.registration) throw new PostcardBuyerError("upload_incomplete");
    const data = await api.completeUpload(publicToken, editToken, pending.registration.uploadId, signal);
    clearPendingUploadId(publicToken);
    state.current = null;
    return data;
  } catch (error) {
    if (
      error instanceof PostcardBuyerError &&
      ["upload_expired", "request_conflict", "upload_superseded"].includes(error.code)
    ) {
      clearPendingUploadId(publicToken);
      state.current = null;
    }
    throw error;
  }
}
