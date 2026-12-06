import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { Button, Panel } from "../../shared/ui";
import { useGiftProducts, useGiftMaterials, type GiftMaterials, type GiftProduct } from "../postcards/giftCatalog";

async function readArtwork(file: File, edge: number, limit: number) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 16 * 1024 * 1024)
    throw new Error("Выберите JPEG, PNG или WebP до 16 МБ.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Редактор изображений недоступен.");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.91, 0.78, 0.6]) {
      const encoded = canvas.toDataURL("image/webp", quality);
      if (encoded.startsWith("data:image/webp;") && encoded.length <= limit) return encoded;
    }
    throw new Error("Не удалось подготовить WebP. Выберите изображение меньшего размера.");
  } finally {
    bitmap.close();
  }
}
function storedImage(url: string) {
  return url.startsWith(import.meta.env.BASE_URL) ? url.slice(import.meta.env.BASE_URL.length) : url;
}
export default function AdminGiftCatalog() {
  const list = useGiftProducts();
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const current = list.data?.find((p) => p.format === selected);
  const materials = useGiftMaterials(selected || null);
  return (
    <Panel>
      <h2>Каталог именных подарков</h2>
      <p>Партнёры скачивают эти изображения и промпт для подготовки наклейки.</p>
      {list.isPending ? (
        <p role="status">Загружаем каталог…</p>
      ) : list.isError ? (
        <Button onClick={() => void list.refetch()}>Повторить загрузку каталога</Button>
      ) : (
        <label>
          Формат подарка{" "}
          <select
            value={selected ?? "choose"}
            onChange={(e) => {
              setSelected(e.target.value === "choose" ? null : e.target.value);
              setNotice("");
            }}
          >
            <option value="choose">Выберите карточку</option>
            <option value="">Новая карточка</option>
            {list.data?.map((p) => (
              <option key={p.format}>{p.format}</option>
            ))}
          </select>
        </label>
      )}
      {selected !== null && (!selected || (current && materials.data)) ? (
        <CatalogForm
          key={selected + ":" + (materials.data?.version ?? 0)}
          product={current}
          materials={selected ? materials.data : undefined}
          onSaved={(format) => {
            setSelected(format);
            setNotice("Карточка сохранена в каталоге партнёров.");
          }}
        />
      ) : (
        selected && (
          <p role="status">
            {materials.isError ? (
              <button onClick={() => void materials.refetch()}>Повторить загрузку материалов</button>
            ) : (
              "Загружаем материалы…"
            )}
          </p>
        )
      )}
      {notice && <p role="status">{notice}</p>}
    </Panel>
  );
}
function CatalogForm({
  product,
  materials,
  onSaved,
}: {
  product?: GiftProduct;
  materials?: GiftMaterials;
  onSaved: (format: string) => void;
}) {
  const cache = useQueryClient();
  const [format, setFormat] = useState(product?.format ?? ""),
    [title, setTitle] = useState(product?.title ?? ""),
    [category, setCategory] = useState(product?.category ?? "");
  const [featured, setFeatured] = useState(product?.featured ?? false),
    [prompt, setPrompt] = useState(materials?.prompt ?? "");
  const [reference, setReference] = useState(materials?.reference ?? ""),
    [mockup, setMockup] = useState(materials?.mockup ?? ""),
    [cover, setCover] = useState(product?.cover ?? "");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function upload(file: File | undefined, isMockup: boolean) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      const image = await readArtwork(file, 1920, 2000000);
      if (isMockup) {
        const thumb = await readArtwork(file, 240, 70000);
        setCover(thumb);
        setMockup(image);
      } else setReference(image);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось прочитать изображение.");
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("Для публикации нужен рабочий кабинет администратора.");
      const { error } = await client.rpc("admin_save_gift_catalog", {
        p_format: format.trim(),
        p_title: title.trim(),
        p_category: category.trim(),
        p_featured: featured,
        p_prompt: prompt.trim(),
        p_cover: storedImage(cover),
        p_reference: storedImage(reference),
        p_mockup: storedImage(mockup),
        p_version: materials?.version ?? 0,
      });
      if (error)
        throw new Error(
          error.code === "40001"
            ? "Карточка с таким форматом уже существует или была изменена. Откройте её заново."
            : "Не удалось сохранить карточку. Проверьте доступ администратора и размер изображений.",
        );
      await cache.invalidateQueries({ queryKey: ["gift-catalog"] });
      onSaved(format.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить карточку.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="admin-gift-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy}>
        <label>
          Формат для QR
          <input
            required
            maxLength={44}
            disabled={!!product}
            value={format}
            onChange={(e) => setFormat(e.target.value)}
          />
        </label>
        <label>
          Название товара
          <input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Категория
          <input required maxLength={40} value={category} onChange={(e) => setCategory(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} /> Показать в
          «Популярном»
        </label>
        {(
          [
            ["Референс наклейки", reference, false],
            ["Мокап готового подарка", mockup, true],
          ] as const
        ).map(([label, image, isMockup]) => (
          <label key={label}>
            {label}
            {image && <img height={90} src={image} alt={label} />}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void upload(e.target.files?.[0], isMockup)}
            />
          </label>
        ))}
        <label>
          Промпт для партнёра
          <textarea required rows={5} maxLength={8000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label>
        <Button
          type="submit"
          disabled={
            busy ||
            !reference ||
            !mockup ||
            !cover ||
            !format.trim() ||
            !title.trim() ||
            !category.trim() ||
            !prompt.trim()
          }
        >
          Сохранить карточку
        </Button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
