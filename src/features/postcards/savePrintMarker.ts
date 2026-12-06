import type { PreparedMedia } from "../../entities/media/model";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { getMediaRepository } from "../media/mediaRepository";
import type { PostcardCard } from "./postcardModel";
export async function savePrintMarker(
  accountId: string,
  projectId: string,
  groupId: string,
  card: PostcardCard,
  blob: Blob,
  signal: AbortSignal,
  onProgress?: (percent: number) => void,
) {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Сервер недоступен.");
  const file = new File([blob], `postcard-${card.public_token}.png`, { type: "image/png" });
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  const prepared: PreparedMedia = {
    file,
    kind: "marker",
    sha256,
    metadata: {
      width: 1200,
      height: 1800,
      exifStripped: true,
      optimization: {
        strategy: "adaptive-image",
        originalWidth: 1200,
        originalHeight: 1800,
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
      requestId: card.id,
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
