import "./GiftCardEditor.css";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import { ArrowLeft, Film, Pencil, Plus, Trash2 } from "lucide-react";
import { useAdminNavigation } from "./useAdminNavigation";
import { Button } from "../../shared/ui";
import { useGiftProducts, useGiftMaterials, type GiftMaterials, type GiftProduct } from "../postcards/giftCatalog";

const AdminGiftLibrary = lazy(() => import("./AdminGiftLibrary"));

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
      const {encodeGiftWebp} = await import("./encodeGiftWebp");
      const blob = await encodeGiftWebp(canvas, quality);
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Не удалось прочитать изображение."));
        reader.readAsDataURL(blob);
      });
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
  const navigation = useAdminNavigation();
  const cache = useQueryClient();
  const list = useGiftProducts();
  const editor = navigation.params.get("giftEditor");
  const format = navigation.params.get("giftFormat");
  const product = list.data?.find((item) => item.format === format);
  const materials = useGiftMaterials(editor === "edit" ? format : null);
  const closeEditor = () => navigation.back({ giftEditor: null, giftFormat: null });
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [removing, setRemoving] = useState<GiftProduct | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (removing) dialog.current?.showModal();
  }, [removing]);
  function closeDelete() {
    dialog.current?.close();
    setRemoving(null);
    setDeleteError("");
  }
  async function remove() {
    if (!removing || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error("Для удаления нужен рабочий кабинет администратора.");
      const { data, error } = await client.rpc("admin_delete_gift_catalog", {
        p_format: removing.format,
        p_version: removing.version,
      });
      if (error || !data)
        throw new Error(
          error?.code === "40001" || !error
            ? "Карточка изменилась. Закройте окно и обновите список."
            : "Не удалось удалить карточку. Проверьте доступ и повторите попытку.",
        );
      await cache.invalidateQueries({ queryKey: ["gift-catalog"] });
      setNotice("Карточка удалена из каталога партнёров.");
      closeDelete();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Не удалось удалить карточку.");
      void list.refetch();
    } finally {
      setDeleting(false);
    }
  }
  function openEditor(item?: GiftProduct) {
    setNotice("");
    navigation.open({ giftEditor: item ? "edit" : "new", giftFormat: item?.format ?? null });
  }
  if (navigation.params.get("giftView") === "library") {
    return (
      <Suspense fallback={<p role="status">Загружаем библиотеку…</p>}>
        <AdminGiftLibrary onBack={() => navigation.back({ giftView: null })} />
      </Suspense>
    );
  }
  if (editor === "new" || editor === "edit")
    return (
      <section className="admin-page admin-gift-page">
        <header className="admin-section-heading admin-page-heading">
          <div>
            <button className="admin-gift-back" onClick={closeEditor}>
              <ArrowLeft size={16} /> Именные подарки
            </button>
            <h1>{editor === "new" ? "Новая карточка" : "Редактирование карточки"}</h1>
          </div>
        </header>
        {editor === "new" || (product && materials.data) ? (
          <CatalogForm
            key={editor === "new" ? "new" : "edit:" + format}
            groups={[...new Set((list.data ?? []).map(item => item.category))]}
            product={editor === "edit" ? product : undefined}
            materials={editor === "edit" ? materials.data : undefined}
            onSaved={() => {
              setNotice("Карточка сохранена в каталоге партнёров.");
              closeEditor();
            }}
          />
        ) : list.isError || materials.isError ? (
          <Button
            variant="ghost"
            onClick={() => {
              void list.refetch();
              if (format) void materials.refetch();
            }}
          >
            Повторить загрузку материалов
          </Button>
        ) : list.isPending || (product && materials.isPending) ? (
          <p role="status">Загружаем материалы…</p>
        ) : (
          <p role="alert">Карточка отсутствует в каталоге.</p>
        )}
      </section>
    );
  const query = search.trim().toLocaleLowerCase("ru");
  const filtered = list.data?.filter((item) =>
    [item.title, item.category, item.format].some((field) => field.toLocaleLowerCase("ru").includes(query)),
  );
  return (
    <section className="admin-page admin-gift-page">
      <header className="admin-section-heading admin-page-heading">
        <h1>Именные подарки</h1>
        <div className="admin-gift-toolbar">
          <Button
            variant="ghost"
            icon={<Film size={16} />}
            data-admin-focus="gift-library"
            onClick={() => navigation.open({ giftView: "library", giftEditor: null, giftFormat: null })}
          >
            Видео и музыка
          </Button>
          <Button icon={<Plus size={17} />} data-admin-focus="create-gift" onClick={() => openEditor()}>
            Добавить карточку
          </Button>
        </div>
      </header>
      {notice && <p role="status">{notice}</p>}
      <label className="admin-gift-search">
        Поиск по каталогу
        <input
          type="search"
          placeholder="Название, формат, категория"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {list.isPending ? (
        <p role="status">Загружаем каталог…</p>
      ) : list.isError ? (
        <div role="alert">
          Не удалось загрузить каталог.{" "}
          <Button variant="ghost" onClick={() => void list.refetch()}>
            Повторить
          </Button>
        </div>
      ) : !filtered?.length ? (
        <p>{query ? "Карточки не найдены." : "Пока нет карточек подарков."}</p>
      ) : (
        <div className="admin-gift-cards">
          {filtered.map((item) => (
            <article key={item.format} className="admin-gift-card">
              <img src={item.cover} alt="" loading="lazy" width="240" height="160" />
              <div className="admin-gift-card-body">
                <p>
                  {item.category}
                  {item.featured && " · В популярном"}
                </p>
                <h2>{item.title}</h2>
                <div className="admin-gift-card-actions">
                  <Button
                    variant="ghost"
                    icon={<Pencil size={16} />}
                    data-admin-focus={"gift-" + item.format}
                    aria-label={"Редактировать " + item.title}
                    onClick={() => openEditor(item)}
                  >
                    Изменить
                  </Button>
                  <button
                    className="admin-gift-delete"
                    aria-label={"Удалить " + item.title}
                    onClick={() => setRemoving(item)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {removing && (
        <dialog
          ref={dialog}
          className="admin-gift-dialog"
          aria-labelledby="gift-delete-heading"
          onCancel={(event) => {
            event.preventDefault();
            if (!deleting) closeDelete();
          }}
        >
          <h2 id="gift-delete-heading">Удалить «{removing.title}»?</h2>
          <p>
            Партнёры больше не смогут выбрать этот подарок для нового заказа. Ранее выданные QR-коды продолжат работать.
          </p>
          {deleteError && <p role="alert">{deleteError}</p>}
          <div>
            <Button autoFocus variant="ghost" disabled={deleting} onClick={closeDelete}>
              Отмена
            </Button>
            <Button variant="danger" disabled={deleting} onClick={() => void remove()}>
              {deleting ? "Удаляем…" : "Удалить карточку"}
            </Button>
          </div>
        </dialog>
      )}
    </section>
  );
}
function CatalogForm({
  groups,
  product,
  materials,
  onSaved,
}: {
  groups: string[];
  product?: GiftProduct;
  materials?: GiftMaterials;
  onSaved: () => void;
}) {
  const cache = useQueryClient();
  const [format] = useState(() => product?.format ?? "gift-" + crypto.randomUUID());
  const [section, setSection] = useState("Карточка");
  const [addingGroup, setAddingGroup] = useState(false);
  const
    [title, setTitle] = useState(product?.title ?? ""),
    [category, setCategory] = useState(product?.category ?? "");
  const [featured, setFeatured] = useState(product?.featured ?? false),
    [prompt, setPrompt] = useState(materials?.prompt ?? "Разместите фото и имя на наклейке, сохранив пропорции референса.");
  const [reference, setReference] = useState(materials?.reference ?? ""),
    [mockup, setMockup] = useState(materials?.mockup ?? ""),
    [cover, setCover] = useState(product?.cover ?? "");
  const [categoryCover, setCategoryCover] = useState(
    product?.categoryCover !== product?.cover ? (product?.categoryCover ?? "") : "",
  );
  const [version] = useState(product && materials ? Math.min(product.version, materials.version) : 0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [shapeChoice, setShapeChoice] = useState<"box" | "bottle" | null>(null);
  const shape =
    shapeChoice ?? (/(?:^|[^\p{L}])(?:cola|кола)(?!\p{L})|бутыл/iu.test(format + " " + category) ? "bottle" : "box");
  const [widthText, setWidthText] = useState("");
  const [heightText, setHeightText] = useState("");
  const [referenceRatio, setReferenceRatio] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [mockupStatus, setMockupStatus] = useState("");
  const widthMm = widthText.trim() ? Number(widthText.replace(",", ".")) : undefined;
  const validWidth = widthMm === undefined || (Number.isFinite(widthMm) && widthMm > 0);
  const autoHeight = widthMm && validWidth && referenceRatio ? widthMm / referenceRatio : undefined;
  const heightMm = autoHeight === undefined || !heightText.trim() ? autoHeight : Number(heightText.replace(",", "."));
  const validHeight = heightMm === undefined || (Number.isFinite(heightMm) && heightMm > 0);

  async function applyMockupAsCover() {
    if (!mockup || busy) return;
    setBusy(true);
    setError("");
    try {
      let blob: Blob;
      if (mockup.startsWith("data:image/webp;base64,")) {
        const bytes = atob(mockup.slice("data:image/webp;base64,".length));
        blob = new Blob([Uint8Array.from(bytes, (character) => character.charCodeAt(0))], { type: "image/webp" });
      } else {
        const response = await fetch(mockup);
        if (!response.ok) throw new Error();
        blob = await response.blob();
      }
      setCover(await readArtwork(new File([blob], "cover.webp", { type: blob.type }), 420, 70000));
      setMockupStatus("Обложка обновлена. Сохраните карточку.");
    } catch {
      setError("Не удалось подготовить обложку из мокапа.");
    } finally {
      setBusy(false);
    }
  }

  async function generateMockup() {
    if (!reference || !referenceRatio || !validWidth || !validHeight || busy) return;
    setBusy(true);
    setGenerating(true);
    setMockupStatus("");
    setError("");
    try {
      const { renderGiftMockup } = await import("./renderGiftMockup");
      const blob = await renderGiftMockup(reference, shape, widthMm, heightMm);
      const file = new File([blob], "gift-mockup.webp", { type: blob.type });
      const image = await readArtwork(file, 1920, 2000000);
      const thumbnail = cover ? null : await readArtwork(file, 420, 70000);
      setMockup(image);
      if (thumbnail) setCover(thumbnail);
      setMockupStatus("Мокап готов. Сохраните карточку, чтобы опубликовать его.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось создать мокап.");
    } finally {
      setBusy(false);
      setGenerating(false);
    }
  }

  async function upload(file: File | undefined, kind: "reference" | "mockup" | "cover" | "categoryCover") {
    if (!file) return;
    if (kind === "mockup") setMockupStatus("");
    setError("");
    setBusy(true);
    try {
      if (kind === "cover" || kind === "categoryCover") {
        const thumb = await readArtwork(file, 420, 70000);
        if (kind === "cover") setCover(thumb);
        else setCategoryCover(thumb);
      } else {
        const image = await readArtwork(file, 1920, 2000000);
        if (kind === "reference") {
          if (image !== reference) setReferenceRatio(null);
          setReference(image);
          setMockupStatus("");
        } else {
          if (!cover) setCover(await readArtwork(file, 420, 70000));
          setMockup(image);
        }
      }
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
        p_version: version,
        p_category_cover: categoryCover ? storedImage(categoryCover) : null,
      });
      if (error) {
        if (error.code === "40001") await cache.invalidateQueries({ queryKey: ["gift-catalog"] });
        throw new Error(
          error.code === "40001"
            ? "Карточка с таким форматом уже существует или была изменена. Откройте её заново."
            : "Не удалось сохранить карточку. Проверьте доступ администратора и размер изображений.",
        );
      }
      await cache.invalidateQueries({ queryKey: ["gift-catalog"] });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить карточку.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="admin-gift-form admin-surface"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy}>
        <nav className="gift-form-sections" aria-label="Разделы карточки">
          {["Карточка","Макет","Обложки"].map(name => <button key={name} type="button" aria-pressed={section === name}
            onClick={() => setSection(name)}>{name}</button>)}
        </nav>
        <div className="gift-form-basics" hidden={section !== "Карточка"}>
        <label>
          Название товара
          <input required maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div role="group" aria-label="Группа подарка">
          <strong>Группа подарка</strong>
          <div className="gift-group-picks">
            {groups.map(name => <button key={name} type="button" aria-pressed={!addingGroup && category === name}
              onClick={() => {setCategory(name);setAddingGroup(false);}}>{name}</button>)}
            <button type="button" aria-pressed={addingGroup} onClick={() => {if (!addingGroup) setCategory("");setAddingGroup(true);}}>+ Новая группа</button>
          </div>
          {addingGroup && <label>Название новой группы<input autoFocus maxLength={40} value={category} onChange={e => setCategory(e.target.value)} /></label>}
        </div>
        <label>
          <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} /> Показать в
          «Популярном»
        </label>
        </div>
        <div className="admin-gift-images" hidden={section === "Карточка"}>
          {(
            [
              ["Референс наклейки", reference, "reference"],
              ["Мокап готового подарка", mockup, "mockup"],
              ["Обложка товара", cover, "cover"],
              ["Обложка категории", categoryCover || cover, "categoryCover"],
            ] as const
          ).map(([label, image, kind]) => (
            <div key={label} hidden={section !== (kind === "reference" || kind === "mockup" ? "Макет" : "Обложки")} className="admin-gift-image-card">
              <label>
                <span>{label}</span>
                {image && (
                  <img
                    key={image}
                    height={90}
                    src={image}
                    alt={kind === "mockup" ? label : ""}
                    onLoad={
                      kind === "reference"
                        ? (e) => {
                            const { naturalWidth, naturalHeight } = e.currentTarget;
                            setReferenceRatio(naturalWidth && naturalHeight ? naturalWidth / naturalHeight : null);
                          }
                        : undefined
                    }
                    onError={
                      kind === "reference"
                        ? () => {
                            setReferenceRatio(null);
                            setError("Не удалось открыть референс. Загрузите изображение заново.");
                          }
                        : undefined
                    }
                  />
                )}
                <span className="admin-gift-upload">
                  {image ? "Заменить изображение" : "Загрузить изображение"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label={label}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      void upload(file, kind);
                    }}
                  />
                </span>
              </label>
              {kind === "cover" && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!mockup || busy}
                  onClick={() => void applyMockupAsCover()}
                >
                  Взять из мокапа
                </Button>
              )}
              {kind === "mockup" && (
                <div className="admin-gift-mockup-tools">
                  <label>
                    Форма упаковки
                    <select
                      value={shape}
                      onChange={(e) => {
                        setShapeChoice(e.target.value === "bottle" ? "bottle" : "box");
                        setMockupStatus("");
                      }}
                    >
                      <option value="box">Коробка или плитка</option>
                      <option value="bottle">Бутылка</option>
                    </select>
                  </label>
                  <small>
                    {shape === "bottle" ? "Модель бутылки диаметром от 65 мм." : "Модель коробки толщиной 12 мм."}
                  </small>
                  <label>
                    Ширина наклейки, мм
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="По пропорциям референса"
                      value={widthText}
                      onChange={(e) => {
                        setWidthText(e.target.value);
                        setMockupStatus("");
                      }}
                      aria-invalid={!validWidth}
                    />
                  </label>
                  {!validWidth && <small>Введите ширину больше нуля.</small>}
                  {autoHeight !== undefined && (
                    <label>
                      Высота наклейки, мм
                      <input
                        type="text"
                        inputMode="decimal"
                        value={heightText}
                        placeholder={autoHeight.toLocaleString("ru-RU", { maximumFractionDigits: 2 })}
                        onChange={(e) => {
                          setHeightText(e.target.value);
                          setMockupStatus("");
                        }}
                        aria-invalid={!validHeight}
                      />
                      <small>По умолчанию — по пропорциям референса.</small>
                    </label>
                  )}
                  {!validHeight && <small>Введите высоту больше нуля.</small>}
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!referenceRatio || !validWidth || !validHeight || busy}
                    onClick={() => void generateMockup()}
                  >
                    {generating ? "Создаём мокап…" : "Создать 3D-мокап"}
                  </Button>
                  {!reference && <small>Сначала загрузите референс наклейки.</small>}
                  {mockupStatus && <small role="status">{mockupStatus}</small>}
                </div>
              )}
            </div>
          ))}
        </div>
        <details hidden={section !== "Карточка"}><summary>Инструкция партнёру</summary>
        <label>
          Промпт для партнёра
          <textarea required rows={5} maxLength={8000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label></details>
        {section === "Карточка" && !mockup && <Button type="button" disabled={!title.trim() || !category.trim()} onClick={() => setSection("Макет")}>Перейти к макету</Button>}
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
