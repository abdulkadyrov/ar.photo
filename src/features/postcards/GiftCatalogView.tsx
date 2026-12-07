import { ArrowDownToLine, ArrowLeft, Copy, ExternalLink, ImagePlus, Search } from "lucide-react";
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

export function GiftDetailHeader({ back }: { back: ReturnType<typeof giftLink> }) {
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
    </header>
  );
}

export function GiftMaterialsPanel({ product }: { product: GiftProduct }) {
  const materials = useGiftMaterials(product.format);
  const [message, setMessage] = useState("");
  const detail = materials.data;
  return (
    <section className="gift-materials" aria-label="Инструменты оформления">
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
          <div className="gift-tools">
            <a
              data-gift-guide="ref"
              aria-label="Скачать референс"
              className="btn btn-ghost"
              href={detail.reference}
              download={product.format + "-референс.webp"}
            >
              <ArrowDownToLine size={18} />
              Референс
            </a>
            <button
              type="button"
              className="btn btn-ghost"
              aria-label="Скопировать промпт"
              data-gift-guide="prompt"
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
              Промпт
            </button>
            <a
              data-gift-guide="chat"
              aria-label="Открыть ChatGPT"
              className="btn btn-ghost"
              href="https://chatgpt.com/"
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={18} />
              ChatGPT
            </a>
            <button
              type="button"
              className="btn btn-ghost"
              aria-label="Загрузить макет"
              data-gift-guide="uploadbtn"
              onClick={() => {
                const input = document.getElementById("gift-image-file") as HTMLInputElement | null;
                if (input && !input.disabled) input.click();
                else document.querySelector<HTMLInputElement>(".gift-permission input")?.focus();
              }}
            >
              <ImagePlus size={18} /> Загрузить
            </button>
          </div>
          <details className="gift-prompt">
            <summary>Промпт для ChatGPT</summary>
            <p style={{ whiteSpace: "pre-wrap" }}>{detail.prompt}</p>
          </details>
          <details className="gift-mockup-detail">
            <summary>Пример готового подарка</summary>
            <img src={detail.mockup} loading="lazy" alt={"Мокап подарка «" + product.format + "»"} />
          </details>
          {message && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}
