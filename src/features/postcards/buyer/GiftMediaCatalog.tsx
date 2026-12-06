import { useState } from "react";

import { collection, uses, catalogMediaUrl, type GiftClip, type GiftSound } from "./giftMedia";
export function GiftMediaCatalog({
  onClip,
  onSound,
}: {
  onClip: (clip: GiftClip) => void;
  onSound: (sound: GiftSound) => void;
}) {
  const [category, setCategory] = useState("Все");
  const [preview, setPreview] = useState<{ id: string; format: "mp4" | "m4a" }>();
  const popular = category === "Популярное";
  const items = collection.filter((item) =>
    popular ? uses(item.id) > 0 : category === "Все" || item.category === category,
  );
  if (popular) items.sort((a, b) => uses(b.id) - uses(a.id));
  return (
    <section className="gift-media-catalog" aria-label="Каталог видео и музыки">
      <h3>Видео и музыка</h3>
      <div className="gift-media-filter">
        {["Все", "Романтика", "Поздравления", "Популярное"].map((label) => (
          <button
            type="button"
            key={label}
            aria-pressed={label === category}
            onClick={() => {
              setCategory(label);
              setPreview(undefined);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {popular && (
        <p>
          {items.length
            ? "Чаще всего выбрано на этом устройстве."
            : "Здесь появятся материалы, которые вы использовали на этом устройстве."}
        </p>
      )}
      <div className="gift-media-grid">
        {items.map((item) => (
          <article key={item.id}>
            {preview?.id === item.id && preview.format === "mp4" ? (
              <video key={item.id} controls playsInline autoPlay src={catalogMediaUrl(item, "mp4")} />
            ) : (
              <img
                loading="lazy"
                src={import.meta.env.BASE_URL + "postcards/previews/" + item.cover + "-v1.webp"}
                alt=""
              />
            )}
            <strong>{item.title}</strong>
            <div>
              <button type="button" onClick={() => setPreview({ id: item.id, format: "mp4" })}>
                Посмотреть
              </button>
              <button type="button" onClick={() => setPreview({ id: item.id, format: "m4a" })}>
                Послушать
              </button>
            </div>
            {preview?.id === item.id && preview.format === "m4a" && (
              <audio controls autoPlay src={catalogMediaUrl(item, "m4a")} />
            )}
            <div>
              <button
                type="button"
                onClick={() => {
                  setPreview(undefined);
                  onClip(item);
                }}
              >
                Взять ролик
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreview(undefined);
                  onSound({ title: item.title, clip: item });
                }}
              >
                Только музыка
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
