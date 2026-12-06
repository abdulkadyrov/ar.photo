import { useQuery } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../../shared/api/supabase";
import { collection, type GiftClip } from "./giftMedia";

export function useGiftLibrary() {
  const library = useQuery({
    queryKey: ["gift-library", "picker"],
    staleTime: 60000,
    queryFn: async ({ signal }): Promise<GiftClip[]> => {
      const client = getSupabaseBrowserClient();
      if (!client) return [];
      const { data, error } = await client
        .from("gift_library")
        .select("id,title,kind,path")
        .order("title")
        .abortSignal(signal);
      if (error) throw new Error("Не удалось загрузить библиотеку.");
      return data.flatMap((row) => {
        if (row.kind !== "audio" && row.kind !== "video") return [];
        return [
          {
            id: row.id,
            title: row.title,
            kind: row.kind,
            path: row.path,
            url: client.storage.from("gift-library").getPublicUrl(row.path).data.publicUrl,
            category: row.kind === "video" ? "Видео" : "Музыка",
          },
        ];
      });
    },
  });
  return { items: [...collection, ...(library.data ?? [])], failed: library.isError, retry: library.refetch };
}
