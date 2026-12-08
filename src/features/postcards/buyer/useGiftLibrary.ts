import { useQuery } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../../shared/api/supabase";
import { collection, type GiftClip } from "./giftMedia";

export function useGiftLibrary() {
  const groups = useQuery({
    queryKey: ["gift-library", "groups"],
    staleTime: 60000,
    queryFn: async ({ signal }) => {
      const client = getSupabaseBrowserClient();
      if (!client) return [];
      const {data, error} = await client.from("gift_library_groups").select("id,name").order("name").abortSignal(signal);
      if (error) throw error;
      return data;
    },
  });
  const library = useQuery({
    queryKey: ["gift-library", "picker"],
    staleTime: 60000,
    queryFn: async ({ signal }): Promise<GiftClip[]> => {
      const client = getSupabaseBrowserClient();
      if (!client) return [];
      const { data, error } = await client
        .from("gift_library")
        .select("id,title,kind,path,group_id,orientation")
        .order("title")
        .abortSignal(signal);
      if (error) throw new Error("Не удалось загрузить библиотеку.");
      return data.flatMap((row) => {
        if (row.kind !== "audio" && row.kind !== "video") return [];
        return [
          {
            id: row.id,
            groupId: row.group_id,
            orientation: row.orientation,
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
  return { items: [...collection, ...(library.data ?? [])], groups: groups.data ?? [], failed: library.isError || groups.isError, retry: () => Promise.all([library.refetch(),groups.refetch()]) };
}
