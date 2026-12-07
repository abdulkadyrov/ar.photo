import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Film, Music2, Trash2, Upload } from "lucide-react";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import type { Tables } from "../../shared/api/database.types";
import { Button } from "../../shared/ui";

type Entry = Tables<"gift_library">;
type Kind = Entry["kind"];
type UploadEntry = { id: string; file: File; title: string; status: "waiting" | "uploading" | "done" | "error"; error?: string };
const uploadStatus = { waiting: "Готов к загрузке", uploading: "Загружается…", done: "Добавлен", error: "Не загружен" };
const bucketName = "gift-library";
const formats = {
  video: { mp4: "video/mp4" },
  audio: { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav" },
} as const;
function client() {
  const instance = getSupabaseBrowserClient();
  if (!instance) throw new Error("Для работы с библиотекой нужен подключённый кабинет администратора.");
  return instance;
}

export default function AdminGiftLibrary({ onBack }: { onBack: () => void }) {
  const cache = useQueryClient();
  const list = useQuery({
    queryKey: ["gift-library", "admin"],
    queryFn: async () => {
      const { data, error } = await client()
        .from("gift_library")
        .select("id,title,kind,path,created_at")
        .order("created_at", { ascending: false });
      if (error) throw new Error("Не удалось загрузить список материалов.");
      return data;
    },
  });
  const [kind, setKind] = useState<Kind>("video");
  const [queue, setQueue] = useState<UploadEntry[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [pendingFiles, setPendingFiles] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (removing) dialog.current?.showModal();
  }, [removing]);
  function closeDelete() {
    dialog.current?.close();
    setRemoving(null);
  }
  async function clearFile(path: string) {
    try {
      const { error } = await client().storage.from(bucketName).remove([path]);
      if (error) throw error;
      setPendingFiles((files) => files.filter((file) => file !== path));
    } catch {
      setPendingFiles((files) => (files.includes(path) ? files : [...files, path]));
    }
  }
  async function uploadOne(entry: UploadEntry) {
    const file = entry.file;
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const mime = Object.entries(formats[kind]).find(([format]) => format === ext)?.[1];
    if (!mime || file.size === 0 || file.size > 50 * 1024 * 1024) {
      throw new Error(kind === "video" ? "Нужно видео MP4 до 50 МБ." : "Нужна музыка MP3, M4A или WAV до 50 МБ.");
    }
    const api = client();
    const existing = await api.from("gift_library").select("id").eq("id", entry.id).maybeSingle();
    if (existing.error) throw new Error("Не удалось проверить загрузку. Попробуйте ещё раз.");
    if (existing.data) return;
    if (kind === "video") {
      const { inspectBuyerVideo } = await import("../postcards/buyer/postcardBuyerMedia");
      await inspectBuyerVideo(file, { maxVideoBytes: 50 * 1024 * 1024, maxVideoSeconds: 120 });
    }
    const path = entry.id + "/source." + ext;
    const uploaded = await api.storage.from(bucketName).upload(path, file, { contentType: mime, upsert: false });
    if (uploaded.error) {
      const objects = await api.storage.from(bucketName).list(entry.id);
      if (objects.error || !objects.data.some(object => object.name === "source." + ext && Number(object.metadata?.size) === file.size)) {
        throw new Error("Не удалось загрузить файл. Проверьте соединение и повторите.");
      }
    }
    const fallback = file.name.replace(/\.[^.]+$/, "").trim() || (kind === "video" ? "Видео" : "Музыка");
    const { error: insertError } = await api.from("gift_library").insert({
      id: entry.id, kind, path, title: (entry.title.trim() || fallback).slice(0, 100),
    });
    if (insertError) {
      const saved = await api.from("gift_library").select("id").eq("id", entry.id).maybeSingle();
      if (saved.error) throw new Error("Проверить сохранение пока не удалось. Повторите загрузку.");
      if (!saved.data) {
        await clearFile(path);
        throw new Error("Не удалось добавить материал в библиотеку.");
      }
    }
  }
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const pending = queue.filter(entry => entry.status !== "done");
    if (!pending.length) return;
    setBusy(true);
    setError("");
    setFeedback("");
    let completed = 0;
    try {
      for (const entry of pending) {
        setQueue(current => current.map(item => item.id === entry.id ? { ...item, status: "uploading", error: undefined } : item));
        try {
          await uploadOne(entry);
          completed += 1;
          setQueue(current => current.map(item => item.id === entry.id ? { ...item, status: "done" } : item));
        } catch (e) {
          const message = e instanceof Error ? e.message : "Не удалось добавить материал.";
          setQueue(current => current.map(item => item.id === entry.id ? { ...item, status: "error", error: message } : item));
        }
      }
      setFeedback("Добавлено материалов: " + completed + " из " + pending.length + ".");
      await cache.invalidateQueries({ queryKey: ["gift-library"] });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!removing || busy) return;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const api = client();
      const { error, data } = await api.from("gift_library").delete().eq("id", removing.id).select("id");
      if (error) throw new Error("Не удалось удалить материал. Попробуйте ещё раз.");
      if (!data?.length) {
        const exists = await api.from("gift_library").select("id").eq("id", removing.id).maybeSingle();
        if (exists.error || exists.data)
          throw new Error("Не удалось удалить материал. Проверьте доступ администратора.");
      }
      await clearFile(removing.path);
      setPreview(null);
      await cache.invalidateQueries({ queryKey: ["gift-library"] });
      closeDelete();
      setFeedback("Материал удалён из библиотеки.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось удалить материал.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="admin-page admin-gift-page admin-gift-library">
      <header className="admin-section-heading admin-page-heading">
        <div>
          <button className="admin-gift-back" disabled={busy} onClick={onBack}>
            <ArrowLeft size={16} />
            Именные подарки
          </button>
          <h1>Видео и музыка</h1>
        </div>
      </header>
      <form className="admin-surface admin-gift-form" onSubmit={upload}>
        <fieldset disabled={busy}>
          <legend>Загрузить материалы</legend>
          <label>
            Тип материала
            <select
              aria-label="Тип материала"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value === "audio" ? "audio" : "video");
                setQueue([]);
                setError("");
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              <option value="video">Видео</option>
              <option value="audio">Музыка</option>
            </select>
          </label>
          <label>
            Файл{" "}
            <span className="admin-gift-upload">
              {kind === "video" ? "Выбрать видео" : "Выбрать музыку"}
              <input
                ref={inputRef}
                aria-label="Файл"
                type="file"
                multiple
                accept={
                  kind === "video" ? ".mp4,video/mp4" : ".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav,audio/x-wav"
                }
                onChange={(event) => {
                  const selected = Array.from(event.target.files ?? []);
                  setQueue(current => {
                    const added = selected.filter(file => !current.some(entry => entry.file.name === file.name && entry.file.size === file.size && entry.file.lastModified === file.lastModified));
                    return [...current, ...added.map(file => ({ id: crypto.randomUUID(), file, title: "", status: "waiting" as const }))];
                  });
                  event.target.value = "";
                }}
              />
            </span>
            <small>{kind === "video" ? "MP4 до 2 минут и 50 МБ" : "MP3, M4A или WAV до 50 МБ"}</small>
          </label>
          <p>Можно выбрать сразу несколько файлов. Название необязательно — используем имя файла.</p>
          {queue.length > 0 && <ul className="library-upload-queue" aria-label="Выбранные материалы">
            {queue.map((entry, index) => <li key={entry.id}>
              <strong>{entry.file.name}</strong>
              <label>Название {index + 1}
                <input maxLength={100} disabled={entry.status === "done"} value={entry.title} placeholder={entry.file.name.replace(/\.[^.]+$/, "").slice(0,100)} onChange={event => {
                  const title = event.target.value;
                  setQueue(current => current.map(item => item.id === entry.id ? { ...item, title } : item));
                }} />
              </label>
              <small role="status">{uploadStatus[entry.status]}</small>
              {entry.error && <p role="alert">{entry.error}</p>}
              {entry.status !== "done" && <button type="button" className="text-link" onClick={() => setQueue(current => current.filter(item => item.id !== entry.id))}>Убрать из списка</button>}
            </li>)}
          </ul>}
          <Button type="submit" disabled={!queue.some(entry => entry.status !== "done") || busy} icon={<Upload size={16} />}>
            {queue.some(entry => entry.status === "error") ? "Повторить незагруженные" : "Добавить в библиотеку"}
          </Button>
          {queue.some(entry => entry.status === "done") && <button type="button" className="text-link" onClick={() => setQueue(current => current.filter(entry => entry.status !== "done"))}>Убрать завершённые из списка</button>}
        </fieldset>
      </form>
      {busy && <p role="status">Сохраняем изменения…</p>}
      {error && !removing && <p role="alert">{error}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {pendingFiles.length > 0 && (
        <div role="alert">
          Остались файлы для удаления из хранилища.{" "}
          <Button
            variant="ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await Promise.all(pendingFiles.map(clearFile));
              } finally {
                setBusy(false);
              }
            }}
          >
            Повторить очистку
          </Button>
        </div>
      )}
      <section className="admin-surface admin-gift-library-items">
        <h2>Материалы библиотеки</h2>
        {list.isPending ? (
          <p role="status">Загружаем материалы…</p>
        ) : list.isError ? (
          <div role="alert">
            {list.error.message}{" "}
            <Button variant="ghost" onClick={() => void list.refetch()}>
              Повторить
            </Button>
          </div>
        ) : !list.data.length ? (
          <p>Пока нет загруженных материалов.</p>
        ) : (
          <ul>
            {list.data.map((item) => {
              const video = item.kind === "video";
              const Icon = video ? Film : Music2;
              const url =
                preview === item.id ? client().storage.from(bucketName).getPublicUrl(item.path).data.publicUrl : null;
              return (
                <li key={item.id}>
                  <div className="admin-gift-library-item">
                    <Icon size={20} aria-hidden="true" />
                    <div>
                      <h3>{item.title}</h3>
                      <small>{video ? "Видео" : "Музыка"}</small>
                    </div>
                    <div className="admin-gift-library-actions">
                      <Button
                        variant="ghost"
                        aria-expanded={Boolean(url)}
                        onClick={() => setPreview(url ? null : item.id)}
                      >
                        {url ? "Закрыть" : video ? "Посмотреть" : "Послушать"}
                      </Button>
                      <button
                        className="admin-gift-delete"
                        disabled={busy}
                        aria-label={"Удалить " + item.title}
                        onClick={() => {
                          setError("");
                          setRemoving(item);
                        }}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>
                  </div>
                  {url &&
                    (video ? (
                      <video controls preload="metadata" playsInline src={url} aria-label={item.title} />
                    ) : (
                      <audio controls preload="metadata" src={url} aria-label={item.title} />
                    ))}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {removing && (
        <dialog
          ref={dialog}
          className="admin-gift-dialog"
          aria-labelledby="gift-media-delete-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) closeDelete();
          }}
        >
          <h2 id="gift-media-delete-title">Удалить «{removing.title}»?</h2>
          <p>Материал исчезнет из каталога для новых подарков. Уже сохранённые видео останутся доступны по QR-коду.</p>
          {error && <p role="alert">{error}</p>}
          <div>
            <Button variant="ghost" autoFocus disabled={busy} onClick={closeDelete}>
              Отмена
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => void remove()}>
              Удалить материал
            </Button>
          </div>
        </dialog>
      )}
    </section>
  );
}
