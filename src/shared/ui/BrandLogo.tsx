import logo from "../brand/khanzama-logo.svg";
import wordmark from "../brand/khanzama-wordmark.svg";

export function BrandLogo({ variant = "framed", decorative = false }: { variant?: "framed" | "wordmark"; decorative?: boolean }) {
  const isWordmark = variant === "wordmark";
  return (
    <img
      className={isWordmark ? "khanzama-logo khanzama-logo-wordmark" : "khanzama-logo"}
      src={isWordmark ? wordmark : logo}
      alt={decorative ? "" : "KHANZAMA"}
      width={isWordmark ? 330 : 96}
      height={isWordmark ? 196 : 120}
    />
  );
}
