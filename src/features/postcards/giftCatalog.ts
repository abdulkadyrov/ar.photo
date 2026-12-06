import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { assertDemoRuntimeEnabled } from "../../shared/config/env";

const asset = z
  .string()
  .regex(/^(gift-catalog\/[a-z-]+\.webp|data:image\/webp;base64,[A-Za-z0-9+/=]+)$/)
  .transform((value) => (value.startsWith("data:") ? value : import.meta.env.BASE_URL + value));
const productSchema = z.object({
  format: z.string(),
  category: z.string(),
  title: z.string(),
  cover: asset,
  featured: z.boolean(),
  version: z.number().int(),
});
const materialsSchema = z.object({ reference: asset, mockup: asset, prompt: z.string(), version: z.number().int() });
const categories = new Map([
  ["Kinder", "kinder"],
  ["Coca-Cola", "cola"],
  ["Alpen Gold", "alpen"],
  ["Алёнка", "alenka"],
]);
function withCategoryCover(item: z.infer<typeof productSchema>) {
  const slug = categories.get(item.format);
  return {
    ...item,
    categoryCover: slug ? import.meta.env.BASE_URL + "gift-catalog/" + slug + "-category.webp" : item.cover,
  };
}
export type GiftProduct = ReturnType<typeof withCategoryCover>;
export type GiftMaterials = z.infer<typeof materialsSchema>;

const examples = [
  ["Kinder", "Шоколад", "Kinder с именной наклейкой", "kinder"],
  ["Coca-Cola", "Напитки", "Именная Coca-Cola", "cola"],
  ["Alpen Gold", "Шоколад", "Именной Alpen Gold", "alpen"],
  ["Алёнка", "Шоколад", "Именная «Алёнка»", "alenka"],
];
export function useGiftProducts() {
  return useQuery({
    queryKey: ["gift-catalog", "products"],
    staleTime: 60000,
    queryFn: async () => {
      const client = getSupabaseBrowserClient();
      if (!client) {
        assertDemoRuntimeEnabled();
        return examples
          .map(([format, category, title, slug]) =>
            productSchema.parse({
              format,
              category,
              title,
              cover: "gift-catalog/" + slug + "-cover.webp",
              featured: true,
              version: 1,
            }),
          )
          .map(withCategoryCover);
      }
      const { data, error } = await client.rpc("gift_catalog_list", {});
      if (error) throw new Error("Не удалось загрузить каталог подарков.");
      return productSchema.array().parse(data).map(withCategoryCover);
    },
  });
}
export function useGiftMaterials(format: string | null) {
  return useQuery({
    queryKey: ["gift-catalog", "materials", format],
    enabled: !!format,
    staleTime: 60000,
    queryFn: async () => {
      const client = getSupabaseBrowserClient();
      if (!client) {
        assertDemoRuntimeEnabled();
        const found = examples.find((e) => e[0] === format);
        if (!found) throw new Error("Материалы для этого формата недоступны.");
        const base = "gift-catalog/" + found[3];
        return materialsSchema.parse({
          reference: base + "-reference.webp",
          mockup: base + "-mockup.webp",
          version: 1,
          prompt: `Создай плоский макет наклейки ${format} по референсу и мокапу, сохрани пропорции референса. Используй портрет с третьего изображения. Сохрани черты лица и возраст. Имя: [впишите имя]. Оставь свободное место для QR-кода.`,
        });
      }
      const { data, error } = await client.rpc("gift_catalog_materials", { p_format: format! });
      if (error || !data) throw new Error("Не удалось загрузить материалы оформления.");
      return materialsSchema.parse(data);
    },
  });
}
