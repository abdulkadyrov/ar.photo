import { ArrowDownToLine, ArrowLeft, Copy, ExternalLink, Search } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { useGiftMaterials, type GiftProduct } from "./giftCatalog";

import { giftLink } from "./giftLink";

export function GiftCatalogView({ products }: { products: GiftProduct[] }) {
  const [params, setParams] = useSearchParams();
  const search = params.get("q") || "";
  const category = params.get("category") || "";
  const format = params.get("brand") || "";
  const categories = Array.from(new Set(products.map((product) => product.category)));
  const matches = products.filter(
    (product) =>
      (!category || category === product.category) &&
      [product.format, product.title, product.category]
        .join(" ")
        .toLocaleLowerCase("ru")
        .includes(search.trim().toLocaleLowerCase("ru")),
  );
  const shown = matches.filter((product) => !format || format === product.format);
  function filter(changes: Record<string, string | null>) {
    setParams(giftLink(params, changes).search, { replace: true, preventScrollReset: true });
  }
  function tiles(items: GiftProduct[]) {
    return (
      <div className="gift-tiles">
        {items.map((product) => (
          <Link
            className="gift-tile"
            state={{ fromGiftCatalog: true }}
            key={product.format}
            to={giftLink(params, { product: product.format, order: null })}
          >
            <img loading="lazy" src={product.cover} alt="" />
            <span>{product.title}</span>
          </Link>
        ))}
      </div>
    );
  }
  const featured = shown.filter((product) => product.featured);
  const rest = shown.filter((product) => !product.featured);
  return (
    <section className="gift-catalog">
      <h1>Каталог</h1>
      <label className="gift-search">
        <Search aria-hidden="true" />
        <input
          type="search"
          aria-label="Найти подарок"
          placeholder="Найти подарок"
          value={search}
          onChange={(event) => filter({ q: event.target.value, brand: null })}
        />
      </label>
      <div className="gift-filters" aria-label="Категории подарков">
        {["", ...categories].map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={category === item}
            onClick={() => filter({ category: item, brand: null })}
          >
            {item || "Все"}
          </button>
        ))}
      </div>
      {matches.length > 0 && (
        <section>
          <h2>Категории</h2>
          <div className="gift-tiles">
            {matches.map((product) => (
              <button
                key={product.format}
                type="button"
                className="gift-tile"
                aria-pressed={format === product.format}
                aria-label={"Категория " + product.format}
                onClick={() => {
                  filter({ brand: format === product.format ? null : product.format });
                  requestAnimationFrame(() =>
                    document.getElementById("gift-products")?.scrollIntoView({ block: "start" }),
                  );
                }}
              >
                <img loading="lazy" src={product.categoryCover} alt="" />
                <span>{product.format}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      <div id="gift-products">
        {format || search || category ? (
          <section>
            <h2>{format || category || "Результаты поиска"}</h2>
            {tiles(shown)}
          </section>
        ) : (
          <>
            {featured.length > 0 && (
              <section>
                <h2>Популярное</h2>
                {tiles(featured)}
              </section>
            )}
            {rest.length > 0 && (
              <section>
                <h2>Подарки</h2>
                {tiles(rest)}
              </section>
            )}
          </>
        )}
        {!shown.length && (
          <p role="status">
            {products.length ? "Подарки не найдены." : "Каталог пока пуст."}{" "}
            {products.length > 0 && (
              <button type="button" onClick={() => filter({ q: null, brand: null, category: null })}>
                Сбросить фильтры
              </button>
            )}
          </p>
        )}
      </div>
    </section>
  );
}

export function GiftDetailHeader({ title, back }: { title: string; back: ReturnType<typeof giftLink> }) {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <header className="gift-detail-header">
      <Link
        to={back}
        replace
        aria-label="Вернуться в каталог"
        onClick={(event) => {
          if (location.state?.fromGiftCatalog && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            navigate(-1);
          }
        }}
      >
        <ArrowLeft size={20} />
        Каталог
      </Link>
      <h1>{title}</h1>
    </header>
  );
}

export function GiftMaterialsPanel({ product }: { product: GiftProduct }) {
  const materials = useGiftMaterials(product.format);
  const [message, setMessage] = useState("");
  const detail = materials.data;
  return (
    <section className="gift-materials">
      <div className="gift-hero-frame" style={{ backgroundImage: `url("${detail?.mockup || product.cover}")` }}>
        <img
          className="gift-detail-hero"
          src={detail?.mockup || product.cover}
          alt={"Мокап подарка «" + product.format + "»"}
        />
      </div>
      <h2>Подготовьте изображение</h2>
      <p>Скачайте референс и мокап. В своём ChatGPT приложите оба файла и портрет получателя, затем вставьте промпт.</p>
      {materials.isPending && <p role="status">Загружаем материалы…</p>}
      {materials.isError && (
        <p role="alert">
          Не удалось загрузить материалы.{" "}
          <button type="button" onClick={() => void materials.refetch()}>
            Повторить
          </button>
        </p>
      )}
      {detail && (
        <>
          <div className="gift-actions gift-downloads">
            <a className="btn btn-ghost" href={detail.reference} download={product.format + "-референс.webp"}>
              <ArrowDownToLine size={18} />
              Скачать референс
            </a>
            <a className="btn btn-ghost" href={detail.mockup} download={product.format + "-мокап.webp"}>
              <ArrowDownToLine size={18} />
              Скачать мокап
            </a>
          </div>
          <details className="gift-prompt">
            <summary>Промпт для ChatGPT</summary>
            <p style={{ whiteSpace: "pre-wrap" }}>{detail.prompt}</p>
          </details>
          <div className="gift-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(detail.prompt);
                  setMessage("Промпт скопирован.");
                } catch {
                  setMessage("Откройте текст промпта и скопируйте его вручную.");
                }
              }}
            >
              <Copy size={18} />
              Скопировать промпт
            </button>
            <a className="btn btn-primary" href="https://chatgpt.com/" target="_blank" rel="noreferrer">
              Открыть ChatGPT
              <ExternalLink size={16} />
            </a>
          </div>
          {message && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}
