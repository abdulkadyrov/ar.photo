import { ArrowRight, Camera, Download, Play, Printer } from "lucide-react";
import { useRef, useState } from "react";
import { Link, type LinkProps } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import "./LandingPage.css";

const base = import.meta.env.BASE_URL;
const publicExampleAssets = {
  image: `${base}demo/example.jpg`,
  video: `${base}demo/example.mp4`,
  viewerRoute: "/ar/example",
};

function LandingLink({ to, children, ...props }: LinkProps & { to: string }) {
  if (window.location.pathname === "/" && base !== "/") {
    return (
      <a {...props} href={to === "/" ? "/" : base + to.slice(1)}>
        {children}
      </a>
    );
  }
  return (
    <Link {...props} to={to}>
      {children}
    </Link>
  );
}

export function PublicBrandHeader() {
  return (
    <header className="public-site-header">
      <LandingLink to="/" className="public-site-brand" aria-label="KHANZAMA — главная">
        <BrandLogo decorative />
        <BrandLogo variant="wordmark" decorative />
      </LandingLink>
      <nav aria-label="Основная навигация">
        <a
          className="public-site-header-detail"
          href={window.location.pathname === "/" ? "#how-it-works" : `${base}#how-it-works`}
        >
          Как это работает
        </a>
        <LandingLink to="/login" className="public-site-login">
          Войти <ArrowRight size={16} aria-hidden="true" />
        </LandingLink>
      </nav>
    </header>
  );
}

export function PublicSiteFooter() {
  return (
    <footer className="public-site-footer">
      <span>KHANZAMA · фотографии с продолжением</span>
      <div>
        <a href={base + "offer.html"}>Тарифы и оферта</a>
        <a href={base + "details.html"}>Реквизиты и контакты</a>
        <LandingLink to="/privacy">Конфиденциальность</LandingLink>
        <LandingLink to="/login">Личный кабинет</LandingLink>
      </div>
    </footer>
  );
}

export function LandingPage() {
  return (
    <div className="public-site">
      <PublicBrandHeader />
      <main id="main-content">
        <section className="public-hero" aria-labelledby="public-hero-title">
          <div className="public-hero-copy">
            <h1 id="public-hero-title">
              Фотографии,
              <br />
              которые оживают
            </h1>
            <p className="public-hero-description">
              Добавьте видео к фотографии. Наведите камеру — и воспоминание оживёт.
            </p>
            <div className="public-hero-actions">
              <LandingLink className="public-action public-action-primary" to="/try">
                Оживить своё фото <ArrowRight size={18} aria-hidden="true" />
              </LandingLink>
              <LandingLink className="public-action public-action-outline" to="/example">
                <Play size={16} aria-hidden="true" /> Посмотреть пример
              </LandingLink>
            </div>
            <p className="public-trial-note">
              Первая деморабота — бесплатно на 3 дня.
              <br />С логотипом KHANZAMA, без банковской карты.
            </p>
          </div>
          <LandingLink
            to="/example"
            className="public-hero-art"
            aria-label="Посмотреть демонстрационный пример открытки"
          >
            <div className="public-art-print">
              <img
                src={`${base}postcards/previews/march-8-v1.webp`}
                alt="Цветочная открытка с букетом тюльпанов"
                width="480"
                height="720"
                fetchPriority="high"
              />
              <span className="public-art-play">
                <Play size={25} fill="currentColor" aria-hidden="true" />
                <span>
                  Посмотреть,
                  <br />
                  как это работает
                </span>
              </span>
            </div>
            <span className="public-art-caption">Открытка с видео · демонстрационный пример</span>
          </LandingLink>
        </section>

        <section id="how-it-works" className="public-how" aria-labelledby="public-how-title">
          <div className="public-section-intro">
            <h2 id="public-how-title">
              У фотографии
              <br />
              появляется продолжение
            </h2>
            <p>Поздравление, знакомый голос или любимый момент — прямо на снимке.</p>
          </div>
          <ol className="public-steps">
            <li>
              <span className="public-step-index" aria-hidden="true">
                1
              </span>
              <div>
                <h3>Фото и видео</h3>
                <p>Выберите фотографию и ролик. Посмотрите, как они сочетаются, перед сохранением.</p>
              </div>
            </li>
            <li>
              <span className="public-step-index" aria-hidden="true">
                2
              </span>
              <div>
                <h3>Ссылка и QR-код</h3>
                <p>Сохраните работу в своём кабинете. Добавьте её QR-код к открытке, снимку или альбому.</p>
              </div>
            </li>
            <li>
              <span className="public-step-index" aria-hidden="true">
                3
              </span>
              <div>
                <h3>Наведите камеру</h3>
                <p>Получатель открывает QR-код, разрешает камеру и наводит её на фотографию.</p>
              </div>
            </li>
          </ol>
        </section>

        <section className="public-occasions" aria-labelledby="public-occasions-title">
          <h2 id="public-occasions-title">
            Для тех, кому хочется
            <br />
            сказать больше
          </h2>
          <div className="public-occasion-layout">
            <img
              src={`${base}postcards/previews/love-meadow-v1.webp`}
              alt="Шаблон романтической открытки с парой на лугу"
              width="480"
              height="720"
              loading="lazy"
            />
            <div className="public-occasion-copy">
              <article>
                <h3>Подарки и поздравления</h3>
                <p>Добавьте к открытке свои слова и голос. Получатель увидит больше, чем напечатано на бумаге.</p>
              </article>
              <article>
                <h3>Семейные фотографии</h3>
                <p>Пусть за снимком останутся смех, движение и целая история этого дня.</p>
              </article>
              <article>
                <h3>Фотоальбомы и студии</h3>
                <p>Объединяйте работы в проекты и альбомы, готовьте QR-коды и управляйте ими в кабинете.</p>
              </article>
            </div>
          </div>
        </section>

        <section id="trial" className="public-trial" aria-labelledby="public-trial-title">
          <div>
            <h2 id="public-trial-title">
              Сначала попробуйте.
              <br />
              На своей фотографии.
            </h2>
            <p>Одна деморабота на аккаунт. Три дня начинаются, когда работа готова к просмотру.</p>
          </div>
          <div className="public-trial-details">
            <ul>
              <li>Свои фото и видео</li>
              <li>QR-код и AR-просмотр</li>
              <li>Отметка «Демо» и логотип KHANZAMA</li>
            </ul>
            <LandingLink className="public-action public-action-cream" to="/try">
              Создать бесплатное демо <ArrowRight size={18} aria-hidden="true" />
            </LandingLink>

          </div>
        </section>

        <section id="pricing" className="public-pricing" aria-labelledby="public-pricing-title">
          <h2 id="public-pricing-title">Для первой истории.<br />И для сотни следующих.</h2>
          <div className="public-pricing-grid">
            <article><h3>Попробовать</h3><strong>0 ₽</strong><p>Одна деморабота</p><div>3 дня с момента готовности работы</div><ul><li>Свои фото и видео</li><li>QR-код и AR-просмотр</li><li>Отметка «Демо»</li></ul><LandingLink to="/try" className="public-action">Попробовать бесплатно</LandingLink></article>
            <article className="public-pricing-featured"><h3>Для партнёра</h3><strong>2 500 ₽ <small>/ 30 дней</small></strong><p>25 работ · 100 ₽ за работу</p><div>Докупка в любой момент</div><ul><li>Работы с фото, видео и QR</li><li>Докупка от 90 ₽ за фото</li><li>Остаток сохраняется</li></ul><LandingLink to="/settings/subscription" className="public-action">Выбрать подписку</LandingLink></article>
            <article><h3>Один подарок</h3><strong>200 ₽</strong><p>Одна работа без подписки</p><div>Фото, видео и QR-код</div><ul><li>Для именного подарка</li><li>QR-код для печати</li><li>Видео сейчас или позже</li></ul><LandingLink to="/settings/subscription" className="public-action">Создать подарок</LandingLink></article>
          </div>
          <p className="public-pricing-note">Баланс подписки сохраняется. Новые работы из него можно создавать, пока действует подписка. <a href={base + "offer.html"}>Условия получения и оферта</a></p>
        </section>

        <section id="questions" className="public-faq" aria-labelledby="public-faq-title">
          <h2 id="public-faq-title">
            Перед первым
            <br />
            живым фото
          </h2>
          <div>
            <details>
              <summary>Нужно устанавливать приложение?</summary>
              <p>
                Просмотр открывается в браузере телефона. Для AR потребуется разрешить доступ к камере. Возможность AR
                зависит от устройства и браузера.
              </p>
            </details>
            <details>
              <summary>Можно попробовать без регистрации?</summary>
              <p>
                Да, готовый демонстрационный пример доступен всем. Чтобы сохранить собственную работу и получить QR-код,
                понадобится аккаунт.
              </p>
              <LandingLink to="/example">
                Открыть готовый пример <ArrowRight size={15} aria-hidden="true" />
              </LandingLink>
            </details>
            <details>
              <summary>Как попробовать AR, если у меня один телефон?</summary>
              <p>
                Сначала посмотрите обычный видеопример. Для AR откройте демонстрационное изображение на другом экране
                или распечатайте его, затем наведите камеру телефона.
              </p>
            </details>
            <details>
              <summary>Что будет через три дня?</summary>
              <p>
                Демопросмотр завершится. В кабинете можно выбрать дальнейшее использование работы на платных условиях.
                QR-код останется прежним — перепечатывать его не потребуется.
              </p>
            </details>
            <details>
              <summary>Можно использовать уже напечатанную фотографию?</summary>
              <p>
                Да. Загрузите цифровой вариант именно этой фотографии и привяжите видео. QR-код можно разместить рядом.
                Для распознавания лучше подходят чёткие, детальные снимки.
              </p>
            </details>
          </div>
        </section>
      </main>
      <PublicSiteFooter />
    </div>
  );
}

export function PublicExamplePage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState(false);
  const viewerUrl = new URL(`${base.replace(/\/$/, "")}/ar/example`, window.location.origin).toString();
  function startPreview() {
    setError(false);
    setStarted(true);
  }
  return (
    <div className="public-site public-example-page">
      <PublicBrandHeader />
      <main id="main-content" className="public-example-main">
        <div className="public-example-intro">
          <LandingLink to="/" className="public-back-link">
            На главную
          </LandingLink>
          <h1>Попробуйте живую открытку</h1>
          <p>Сначала посмотрите видео. Затем откройте камеру и проверьте AR на этой же открытке.</p>
        </div>
        <div className="public-example-layout">
          <figure className="public-example-figure">
            <div className="public-example-media">
              {started ? (
                <video
                  ref={videoRef}
                  src={publicExampleAssets.video}
                  poster={publicExampleAssets.image}
                  controls
                  playsInline
                  autoPlay
                  muted
                  loop
                  preload="metadata"
                  onError={() => setError(true)}
                  aria-label="Демонстрационная анимация цветочной открытки"
                />
              ) : (
                <img
                  src={publicExampleAssets.image}
                  alt="Демонстрационная открытка с цветами для AR-просмотра"
                  width="720"
                  height="1080"
                />
              )}
              {!started && (
                <button type="button" className="public-example-play" onClick={startPreview}>
                  <Play size={24} aria-hidden="true" /> Смотреть видео
                </button>
              )}
              <span className="public-example-badge">KHANZAMA · Демо</span>
            </div>
            <figcaption>
              Демонстрационная анимация, без звука. В своей работе вы сможете использовать собственное видео.
            </figcaption>
            {error && (
              <div role="alert" className="public-example-error">
                <p>Не удалось загрузить видео. Проверьте подключение и попробуйте ещё раз.</p>
                <button
                  type="button"
                  onClick={() => {
                    setError(false);
                    videoRef.current?.load();
                  }}
                >
                  Повторить загрузку
                </button>
              </div>
            )}
          </figure>
          <section className="public-example-instructions" aria-labelledby="example-ar-title">
            <h2 id="example-ar-title">Теперь — на бумаге</h2>
            <ol>
              <li>Распечатайте открытку или откройте её на другом экране.</li>
              <li>На телефоне нажмите «Открыть AR-камеру» и разрешите доступ к камере.</li>
              <li>Наведите камеру на всю открытку. Видео появится поверх изображения.</li>
            </ol>
            <div className="public-example-actions">
              <a
                className="public-action public-action-outline"
                href={publicExampleAssets.image}
                download="KHANZAMA-demo.jpg"
              >
                <Download size={18} aria-hidden="true" /> Скачать открытку
              </a>
              <button type="button" className="public-action public-action-outline" onClick={() => window.print()}>
                <Printer size={18} aria-hidden="true" /> Распечатать
              </button>
              <LandingLink className="public-action public-action-primary" to={publicExampleAssets.viewerRoute}>
                <Camera size={18} aria-hidden="true" /> Открыть AR-камеру
              </LandingLink>
            </div>
            <div className="public-example-qr">
              <QRCodeSVG value={viewerUrl} size={104} level="M" marginSize={4} title="QR-код для просмотра демо в AR" />
              <p>Если вы открыли эту страницу на компьютере, отсканируйте QR-код телефоном.</p>
            </div>
            <p className="public-example-own">
              Получилось?{" "}
              <LandingLink to="/try">
                Оживите свою фотографию <ArrowRight size={15} aria-hidden="true" />
              </LandingLink>
            </p>
          </section>
        </div>
        <div className="public-example-print" data-print-root>
          <img src={publicExampleAssets.image} alt="Открытка для печати" />
          <div>
            <QRCodeSVG value={viewerUrl} size={96} marginSize={4} />
            <p>
              KHANZAMA · Демонстрационный пример
              <br />
              Откройте QR-код и наведите камеру на открытку
            </p>
          </div>
        </div>
      </main>
      <PublicSiteFooter />
    </div>
  );
}
