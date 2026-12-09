import { ArrowRight, Camera, Clapperboard, Download, Images, LockKeyhole, Menu, Pause, Play, Printer } from "lucide-react";
import { useRef, useState } from "react";
import { Link, type LinkProps } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import { kinderShowcase } from "../../shared/demo/kinderShowcase";
import "./LandingPage.css";
import "./GiftHome.css";

const base = import.meta.env.BASE_URL;
const publicExampleAssets = {
  image: base + kinderShowcase.image,
  video: base + kinderShowcase.video,
  viewerRoute: "/ar/" + kinderShowcase.slug,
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
  const [menuOpen, setMenuOpen] = useState(false);
  const links = <>
    <a href="#how-it-works" onClick={() => setMenuOpen(false)}>Как это работает</a>
    <LandingLink to="/gifts">Подарки</LandingLink>
    <a href="#pricing" onClick={() => setMenuOpen(false)}>Для бизнеса</a>
  </>;
  return (
    <div className="public-site gift-home">
      <header className="gift-home-header">
        <LandingLink to="/" className="gift-home-brand">ХАН ЗАМА</LandingLink>
        <nav className="gift-home-links" aria-label="Разделы сайта">{links}</nav>
        <LandingLink to="/login">Войти</LandingLink>
        <LandingLink to="/gifts" className="gift-home-start">Начать</LandingLink>
        <button type="button" className="gift-home-menu" aria-label="Меню" aria-expanded={menuOpen}
          aria-controls="gift-home-navigation" onClick={() => setMenuOpen(!menuOpen)}><Menu /></button>
        <nav id="gift-home-navigation" hidden={!menuOpen} aria-label="Мобильное меню">{links}</nav>
      </header>
      <main id="main-content">
        <section className="gift-home-hero" aria-labelledby="public-hero-title">
          <div className="gift-home-copy">
            <h1 id="public-hero-title">Подарки,<br />которые оживают</h1>
            <p>Добавьте видео к шоколадке, открытке или букету. Наведите камеру — и воспоминание оживёт прямо на подарке.</p>
          </div>
          <img className="gift-home-photo" src={base + "landing/gift-camera.webp"} width="852" height="480"
            alt="Именные Kinder и Pepero. На экране телефона прямо на коробке играет видео мальчика на велосипеде." fetchPriority="high" />
          <div className="gift-home-actions">
            <LandingLink to="/gifts">Создать подарок</LandingLink>
            <LandingLink to="/example"><Play size={16} fill="currentColor" /> Посмотреть пример</LandingLink>
            <small>Для себя и вашего бизнеса</small>
          </div>
        </section>
        <section className="gift-home-how" id="how-it-works">
          <h2>Как это работает</h2>
          <ol>
            <li><Images /><div><h3>Выберите шаблон</h3><p>Шоколадка, открытка или другой подарок.</p></div></li>
            <li><Clapperboard /><div><h3>Добавьте фото и видео</h3><p>Загрузите ролик сами или передайте QR клиенту.</p></div></li>
            <li><Printer /><div><h3>Распечатайте наклейку с QR</h3><p>Получатель сканирует код и наводит камеру на фото.</p></div></li>
          </ol>
          <p className="gift-home-private"><LockKeyhole size={20} /> Клиент может загрузить личное видео сам. Магазин его не видит.</p>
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
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState(false);
  const viewerUrl = new URL(base + publicExampleAssets.viewerRoute.slice(1), window.location.origin).toString();
  function startPreview() {
    setError(false);
    if (!started) setStarted(true);
    else if (videoRef.current?.paused) void videoRef.current.play().catch(() => setError(true));
    else videoRef.current?.pause();
  }
  return (
    <div className="public-site public-example-page">
      <PublicBrandHeader />
      <main id="main-content" className="public-example-main">
        <div className="public-example-intro">
          <LandingLink to="/" className="public-back-link">
            На главную
          </LandingLink>
          <h1>Как оживает именной Kinder</h1>
          <p>Нажмите «Смотреть видео». На экране телефона прямо на коробке появятся Молния Маккуин и Мэтр.</p>
        </div>
        <div className="public-example-layout">
          <figure className="public-example-figure">
            <div className="kinder-scene">
              <img className="kinder-package" src={publicExampleAssets.image} alt="Именная коробка Kinder с мальчиком в чёрной футболке" />
              <div className="kinder-phone">
                <div className="kinder-screen">
                  <div className="kinder-face">
                    <img src={publicExampleAssets.image} alt="" />
                    {started && <video ref={videoRef} src={publicExampleAssets.video}
                      autoPlay playsInline loop onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                      onError={() => setError(true)} aria-label="Тачки на лицевой стороне Kinder" />}
                  </div>
                </div>
              </div>
            </div>
            <button type="button" className="public-action public-action-primary kinder-play" onClick={startPreview}>
              {playing ? <Pause size={18} /> : <Play size={18} />}
              {playing ? "Пауза" : "Смотреть видео"}
            </button>
            <figcaption>«Тачки» · ролик из каталога подарков</figcaption>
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
            <h2 id="example-ar-title">Попробуйте с камерой</h2>
            <ol>
              <li>Распечатайте макет Kinder или откройте его на другом экране.</li>
              <li>На телефоне нажмите «Открыть AR-камеру» и разрешите доступ к камере.</li>
              <li>Наведите камеру на лицевую сторону коробки. Видео появится поверх изображения.</li>
            </ol>
            <div className="public-example-actions">
              <a
                className="public-action public-action-outline"
                href={publicExampleAssets.image}
                download="KHANZAMA-Kinder.jpg"
              >
                <Download size={18} aria-hidden="true" /> Скачать макет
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
          <img src={publicExampleAssets.image} alt="Макет Kinder для печати" />
          <div>
            <QRCodeSVG value={viewerUrl} size={96} marginSize={4} />
            <p>
              KHANZAMA · Демонстрационный пример
              <br />
              Откройте QR-код и наведите камеру на макет Kinder
            </p>
          </div>
        </div>
      </main>
      <PublicSiteFooter />
    </div>
  );
}
