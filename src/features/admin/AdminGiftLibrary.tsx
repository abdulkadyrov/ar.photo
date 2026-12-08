import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Film, Music2, Play, Trash2, Upload } from "lucide-react";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import type { Tables } from "../../shared/api/database.types";
import { Button } from "../../shared/ui";
import GiftVideoCard from "../../shared/ui/GiftVideoCard";
import "./GiftUploadQueue.css";
import "./GiftLibraryCatalog.css";
import "./GiftLibraryChoices.css";

type Entry = Tables<"gift_library">;
type Kind = Entry["kind"];
type UploadEntry = {
  id: string;
  file: File;
  title: string;
  status: "waiting" | "uploading" | "done" | "error";
  error?: string;
};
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

function LocalAudioPreview({ file }: { file: File }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const media = audioRef.current;
    if (!media) return;
    const url = URL.createObjectURL(file);
    media.src = url;
    void media.play().catch(() => {
      /* Native controls support manual playback. */
    });
    return () => {
      media.pause();
      media.removeAttribute("src");
      media.load();
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return <audio ref={audioRef} controls aria-label={file.name} />;
}

export default function AdminGiftLibrary({ onBack }: { onBack: () => void }) {
  const cache = useQueryClient();
  const groups = useQuery({
    queryKey: ["gift-library", "groups"],
    queryFn: async () => {
      const { data, error } = await client().from("gift_library_groups").select("id,name").order("name");
      if (error) throw new Error("Не удалось загрузить группы.");
      return data;
    },
  });
  const list = useQuery({
    queryKey: ["gift-library", "admin"],
    queryFn: async () => {
      const { data, error } = await client()
        .from("gift_library")
        .select("id,title,kind,path,created_at,group_id,orientation")
        .order("created_at", { ascending: false });
      if (error) throw new Error("Не удалось загрузить список материалов.");
      return data;
    },
  });
  const [uploadGroup, setUploadGroup] = useState("");
  const [newUploadGroup, setNewUploadGroup] = useState("");
  async function createUploadGroup() {
    if (busy || !newUploadGroup.trim()) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await client()
        .from("gift_library_groups")
        .insert({ name: newUploadGroup.trim() })
        .select("id,name")
        .single();
      if (error) throw error;
      await groups.refetch();
      setUploadGroup(data.id);
      setNewUploadGroup("");
    } catch {
      setError("Не удалось создать группу. Проверьте название и повторите.");
    } finally {
      setBusy(false);
    }
  }
  const [kind, setKind] = useState<Kind>("video");
  const [queue, setQueue] = useState<UploadEntry[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<Entry | null>(null);

  const [groupFilter, setGroupFilter] = useState("all");
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [destination, setDestination] = useState("");
  const [editingGroup, setEditingGroup] = useState<"new" | "rename" | null>(null);
  const [groupName, setGroupName] = useState("");
  const visibleItems = (list.data ?? []).filter(
    (item) => groupFilter === "all" || (item.group_id ?? "none") === groupFilter,
  );
  function filterGroup(id: string) {
    setEditingItem(null);
    setGroupFilter(id);
    setSelected([]);
    setPlayingId(null);
    setEditingGroup(null);
  }
  async function saveGroup(event: FormEvent) {
    event.preventDefault();
    if (busy || !groupName.trim()) return;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const table = client().from("gift_library_groups");
      const values = { name: groupName.trim() };
      const mutation = editingGroup === "new" ? table.insert(values) : table.update(values).eq("id", groupFilter);
      const result = await mutation.select("id").single();
      if (result.error) throw result.error;
      await cache.invalidateQueries({ queryKey: ["gift-library", "groups"] });
      filterGroup(result.data.id);
      setFeedback("Группа сохранена.");
    } catch {
      setError("Не удалось сохранить группу. Проверьте название и повторите.");
    } finally {
      setBusy(false);
    }
  }
  const [editingItem, setEditingItem] = useState<{id:string; title:string; group:string} | null>(null);
  async function saveItem(event: FormEvent) {
    event.preventDefault();
    if (!editingItem || busy || !editingItem.title.trim()) return;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const {error} = await client().from("gift_library")
        .update({title: editingItem.title.trim(), group_id: editingItem.group || null})
        .eq("id", editingItem.id).select("id").single();
      if (error) throw error;
      await cache.invalidateQueries({queryKey:["gift-library"]});
      setEditingItem(null);
      setFeedback("Материал сохранён.");
    } catch {
      setError("Не удалось сохранить материал. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }
  async function moveSelected() {
    if (busy || !selected.length || !destination) return;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const { data, error } = await client()
        .from("gift_library")
        .update({ group_id: destination === "none" ? null : destination })
        .in("id", selected)
        .select("id");
      if (error || data.length !== selected.length) throw new Error();
      setSelecting(false);
      filterGroup(destination);
      setDestination("");
      setFeedback("Группа материалов изменена.");
    } catch {
      setError("Не удалось переместить все материалы. Проверьте список и повторите.");
    } finally {
      await cache.invalidateQueries({ queryKey: ["gift-library"] });
      setBusy(false);
    }
  }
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
    let orientation: Entry["orientation"] = null;
    if (kind === "video") {
      const { inspectBuyerVideo } = await import("../postcards/buyer/postcardBuyerMedia");
      const {width, height} = await inspectBuyerVideo(file, { maxVideoBytes: 50 * 1024 * 1024, maxVideoSeconds: 120 });
      orientation = width === height ? "square" : width > height ? "landscape" : "portrait";
    }
    const path = entry.id + "/source." + ext;
    const uploaded = await api.storage.from(bucketName).upload(path, file, { contentType: mime, upsert: false });
    if (uploaded.error) {
      const objects = await api.storage.from(bucketName).list(entry.id);
      if (
        objects.error ||
        !objects.data.some((object) => object.name === "source." + ext && Number(object.metadata?.size) === file.size)
      ) {
        throw new Error("Не удалось загрузить файл. Проверьте соединение и повторите.");
      }
    }
    const fallback = file.name.replace(/\.[^.]+$/, "").trim() || (kind === "video" ? "Видео" : "Музыка");
    const { error: insertError } = await api.from("gift_library").insert({
      id: entry.id,
      orientation,
      group_id: uploadGroup || null,
      kind,
      path,
      title: (entry.title.trim() || fallback).slice(0, 100),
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
    if (busy || uploadGroup === "new") return;
    const pending = queue.filter((entry) => entry.status !== "done");
    if (!pending.length) return;
    setBusy(true);
    setError("");
    setFeedback("");
    let completed = 0;
    try {
      for (const entry of pending) {
        setQueue((current) =>
          current.map((item) => (item.id === entry.id ? { ...item, status: "uploading", error: undefined } : item)),
        );
        try {
          await uploadOne(entry);
          completed += 1;
          setQueue((current) => current.map((item) => (item.id === entry.id ? { ...item, status: "done" } : item)));
        } catch (e) {
          const message = e instanceof Error ? e.message : "Не удалось добавить материал.";
          setQueue((current) =>
            current.map((item) => (item.id === entry.id ? { ...item, status: "error", error: message } : item)),
          );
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
      setPlayingId(null);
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
    <section
      className="admin-page admin-gift-page admin-gift-library"
      onPlayCapture={(event) => {
        event.currentTarget.querySelectorAll<HTMLMediaElement>("audio,video").forEach((media) => {
          if (media !== event.target) media.pause();
        });
      }}
    >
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
          <fieldset className="library-choice-field">
            <legend>Тип материала</legend>
            <div className="library-kind-options">
              {([{ value: "video", title: "Видео", Icon: Film }, { value: "audio", title: "Музыка", Icon: Music2 }] as const).map(({ value, title, Icon }) => (
                <label className="library-choice" key={value}>
                  <input type="radio" name="library-material-kind" value={value} checked={kind === value}
                    onChange={() => {
                      setKind(value);
                      setQueue([]);
                      setError("");
                      if (inputRef.current) inputRef.current.value = "";
                    }} />
                  <Icon size={20} aria-hidden="true" />
                  <span>{title}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="library-choice-field">
            <legend>Группа для загрузки</legend>
            <div className="library-group-options">
              {[{ id: "", name: "Без группы" }, ...(groups.data ?? []), { id: "new", name: "Новая группа…" }].map((group) => (
                <label className="library-choice" key={group.id}>
                  <input type="radio" name="library-upload-group" value={group.id} checked={uploadGroup === group.id}
                    onChange={() => setUploadGroup(group.id)} />
                  <span>{group.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {uploadGroup === "new" && (
            <>
              <label>
                Название новой группы
                <input
                  maxLength={80}
                  value={newUploadGroup}
                  onChange={(event) => setNewUploadGroup(event.target.value)}
                />
              </label>
              <Button
                type="button"
                variant="ghost"
                disabled={!newUploadGroup.trim()}
                onClick={() => void createUploadGroup()}
              >
                Создать и выбрать
              </Button>
            </>
          )}
          {groups.isError && (
            <button type="button" className="text-link" onClick={() => void groups.refetch()}>
              Повторить загрузку групп
            </button>
          )}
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
                  setQueue((current) => {
                    const added = selected.filter(
                      (file) =>
                        !current.some(
                          (entry) =>
                            entry.file.name === file.name &&
                            entry.file.size === file.size &&
                            entry.file.lastModified === file.lastModified,
                        ),
                    );
                    return [
                      ...current,
                      ...added.map((file) => ({
                        id: crypto.randomUUID(),
                        file,
                        title: "",
                        status: "waiting" as const,
                      })),
                    ];
                  });
                  event.target.value = "";
                }}
              />
            </span>
            <small>{kind === "video" ? "MP4 до 2 минут и 50 МБ" : "MP3, M4A или WAV до 50 МБ"}</small>
          </label>

          {queue.length > 0 && (
            <ul className="library-upload-queue compact-upload-queue" aria-label="Выбранные материалы">
              {queue.map((entry, index) => (
                <li key={entry.id}>
                  {kind === "video" ? (
                    <GiftVideoCard
                      source={entry.file}
                      title={entry.file.name}
                      playLabel={"Воспроизвести " + entry.file.name}
                      active={playingId === "queue-" + entry.id}
                      onActivate={() => setPlayingId("queue-" + entry.id)}
                    />
                  ) : (
                    <div className="queue-preview-panel">
                      <button
                        type="button"
                        className="queue-play"
                        aria-label={
                          (playingId === "queue-" + entry.id ? "Закрыть " : "Воспроизвести ") + entry.file.name
                        }
                        aria-expanded={playingId === "queue-" + entry.id}
                        onClick={() => setPlayingId(playingId === "queue-" + entry.id ? null : "queue-" + entry.id)}
                      >
                        {playingId === "queue-" + entry.id ? "×" : "▶ Проиграть"}
                      </button>
                      {playingId === "queue-" + entry.id && <LocalAudioPreview file={entry.file} />}
                    </div>
                  )}
                  <strong title={entry.file.name}>{entry.file.name}</strong>
                  <label>
                    Название {index + 1}
                    <input
                      maxLength={100}
                      disabled={entry.status === "done"}
                      value={entry.title}
                      placeholder={entry.file.name.replace(/\.[^.]+$/, "").slice(0, 100)}
                      onChange={(event) => {
                        const title = event.target.value;
                        setQueue((current) =>
                          current.map((item) => (item.id === entry.id ? { ...item, title } : item)),
                        );
                      }}
                    />
                  </label>
                  <small role="status">{uploadStatus[entry.status]}</small>
                  {entry.error && <p role="alert">{entry.error}</p>}
                  {entry.status !== "done" && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => setQueue((current) => current.filter((item) => item.id !== entry.id))}
                    >
                      Убрать из списка
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Button
            type="submit"
            disabled={uploadGroup === "new" || !queue.some((entry) => entry.status !== "done") || busy}
            icon={<Upload size={16} />}
          >
            {queue.some((entry) => entry.status === "error") ? "Повторить незагруженные" : "Добавить в библиотеку"}
          </Button>
          {queue.some((entry) => entry.status === "done") && (
            <button
              type="button"
              className="text-link"
              onClick={() => setQueue((current) => current.filter((entry) => entry.status !== "done"))}
            >
              Убрать завершённые из списка
            </button>
          )}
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
        <nav aria-label="Группы материалов" className="gift-library-tabs">
          {[{ id: "all", name: "Все" }, { id: "none", name: "Без группы" }, ...(groups.data ?? [])].map((group) => (
            <button
              type="button"
              key={group.id}
              aria-pressed={groupFilter === group.id}
              disabled={busy}
              onClick={() => filterGroup(group.id)}
            >
              {group.name}
            </button>
          ))}
        </nav>
        {groups.isError && (
          <p role="alert">
            Не удалось загрузить группы.{" "}
            <button type="button" onClick={() => void groups.refetch()}>
              Повторить
            </button>
          </p>
        )}
        <div className="gift-library-tools">
          <button
            disabled={busy}
            onClick={() => {
              setEditingGroup("new");
              setGroupName("");
            }}
          >
            Создать группу
          </button>
          {groups.data?.some((g) => g.id === groupFilter) && (
            <button
              disabled={busy}
              onClick={() => {
                setGroupName(groups.data.find((g) => g.id === groupFilter)?.name ?? "");
                setEditingGroup("rename");
              }}
            >
              Переименовать
            </button>
          )}
          {!!list.data?.length && (
            <button
              disabled={busy}
              aria-pressed={selecting}
              onClick={() => {
                setSelecting(!selecting);
                setSelected([]);
                setDestination("");
              }}
            >
              {selecting ? "Отменить выбор" : "Выбрать материалы"}
            </button>
          )}
        </div>
        {editingGroup && (
          <form className="gift-group-edit" onSubmit={saveGroup}>
            <label>
              Название группы
              <input required maxLength={80} value={groupName} onChange={(e) => setGroupName(e.target.value)} />
            </label>
            <button disabled={busy || !groupName.trim()}>Сохранить</button>
            <button type="button" disabled={busy} onClick={() => setEditingGroup(null)}>
              Отмена
            </button>
          </form>
        )}
        {selecting && (
          <div className="gift-group-edit">
            <label>
              Переместить в группу
              <select value={destination} disabled={busy} onChange={(e) => setDestination(e.target.value)}>
                <option value="">Выберите группу</option>
                <option value="none">Без группы</option>
                {groups.data?.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy || !destination || !selected.length} onClick={() => void moveSelected()}>
              Переместить ({selected.length})
            </button>
          </div>
        )}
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
        ) : visibleItems.length ? (
          <ul className="gift-library-grid">
            {visibleItems.map((item) => {
              const video = item.kind === "video";
              const Icon = video ? Film : Music2;
              const url = client().storage.from(bucketName).getPublicUrl(item.path).data.publicUrl;
              return (
                <li key={item.id}>
                  {video ? (
                    <GiftVideoCard
                      source={url}
                      title={item.title}
                      playLabel={"Посмотреть " + item.title}
                      active={playingId === item.id}
                      onActivate={() => setPlayingId(item.id)}
                    />
                  ) : (
                    <div className="gift-library-player">
                      {playingId === item.id ? (
                        <audio controls autoPlay src={url} aria-label={item.title} />
                      ) : (
                        <button
                          className="gift-library-play"
                          aria-label={"Послушать " + item.title}
                          onClick={() => setPlayingId(item.id)}
                        >
                          <Play size={20} />
                        </button>
                      )}
                    </div>
                  )}
                  <h3 title={item.title}>{item.title}</h3>
                  <div className="gift-library-caption">
                    <button type="button" aria-label={"Изменить " + item.title} disabled={busy}
                      onClick={() => setEditingItem({id:item.id,title:item.title,group:item.group_id ?? ""})}>
                      <Pencil size={16} />
                    </button>
                    <Icon size={14} />
                    <span>{video ? "Видео" : "Музыка"}</span>
                    <button
                      className="admin-gift-delete"
                      disabled={busy}
                      aria-label={"Удалить " + item.title}
                      onClick={() => {
                        setError("");
                        setRemoving(item);
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  {editingItem?.id === item.id && (
                    <form className="gift-item-edit" onSubmit={saveItem}>
                      <label>Название<input autoFocus required maxLength={100} value={editingItem.title}
                        onChange={e => setEditingItem({...editingItem,title:e.target.value})} /></label>
                      <label>Группа<select value={editingItem.group} onChange={e => setEditingItem({...editingItem,group:e.target.value})}>
                        <option value="">Без группы</option>
                        {groups.data?.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                      </select></label>
                      <button disabled={busy || !editingItem.title.trim()}>Сохранить</button>
                      <button type="button" disabled={busy} onClick={() => setEditingItem(null)}>Отмена</button>
                    </form>
                  )}
                  {selecting && (
                    <label className="gift-library-choice">
                      <input
                        type="checkbox"
                        disabled={busy}
                        aria-label={"Выбрать " + item.title}
                        checked={selected.includes(item.id)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id),
                          )
                        }
                      />
                      Выбрать
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>В этой группе пока нет материалов.</p>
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
