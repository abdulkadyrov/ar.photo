import logo from "../brand/khanzama-logo.svg";
import wordmark from "../brand/khanzama-wordmark.svg";

export function BrandLogo({ variant = "framed" }: { variant?: "framed" | "wordmark" }) {
  const isWordmark = variant === "wordmark";
  return (
    <img
      className={isWordmark ? "khanzama-logo khanzama-logo-wordmark" : "khanzama-logo"}
      src={isWordmark ? wordmark : logo}
      alt="KHANZAMA"
      width={isWordmark ? 330 : 96}
      height={isWordmark ? 196 : 120}
    />
  );
}
