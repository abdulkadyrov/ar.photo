import type { PreparedMedia } from "../../entities/media/model";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { getMediaRepository } from "../media/mediaRepository";
import type { PostcardCard } from "./postcardModel";
import { readPrintPngSize } from "./postcardPrint";
export async function savePrintMarker(
  accountId: string,
  projectId: string,
  groupId: string,
  card: PostcardCard,
  blob: Blob,
  signal: AbortSignal,
  onProgress?: (percent: number) => void,
  uploadRequestId = card.id,
) {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Сервер недоступен.");
  const file = new File([blob], `postcard-${card.public_token}.png`, { type: "image/png" });
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  const { width, height } = await readPrintPngSize(blob);
  const prepared: PreparedMedia = {
    file,
    kind: "marker",
    sha256,
    metadata: {
      width,
      height,
      exifStripped: true,
      optimization: {
        strategy: "adaptive-image",
        originalWidth: width,
        originalHeight: height,
        originalBytes: file.size,
        uploadBytes: file.size,
        savedBytes: 0,
        reductionPercent: 0,
        optimized: false,
      },
    },
  };
  const asset = await getMediaRepository().upload(
    {
      accountId,
      projectId: projectId,
      groupId: groupId,
      kind: "marker",
      file,
      requestId: uploadRequestId,
    },
    prepared,
    ({ uploadedBytes, totalBytes }) => onProgress?.(Math.round((uploadedBytes / totalBytes) * 100)),
    signal,
  );

  const attached = await client.rpc("postcard_attach_print_marker", {
    p_account_id: accountId,
    p_card_id: card.id,
    p_asset_id: asset.id,
  });
  if (attached.error?.details === "photo_credits_exhausted")
    throw new Error("Работы в пакете закончились. Пополните остаток и повторите сохранение.");
  if (attached.error)
    throw new Error("Не удалось закрепить печатное изображение за открыткой. Обновите список и повторите.");
}
