import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import "./ConsentDetails.css";

export function ConsentDetails({
  children,
  title = "Условия использования материалов",
}: {
  children: ReactNode;
  title?: string;
}) {
  return (
    <details className="consent-details">
      <summary>{title}</summary>
      <div>
        <p>{children}</p>
        <nav aria-label="Документы сервиса">
          <Link to="/privacy" target="_blank" rel="noreferrer">
            Камера и конфиденциальность ↗
          </Link>
          <a href={import.meta.env.BASE_URL + "offer.html"} target="_blank" rel="noreferrer">
            Публичная оферта ↗
          </a>
        </nav>
      </div>
    </details>
  );
}
