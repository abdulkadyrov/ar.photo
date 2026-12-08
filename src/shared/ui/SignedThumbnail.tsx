import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Image as ImageIcon } from "lucide-react";

type Props = {
  bucket: string;
  path: string;
  width: number;
  alt: string;
  className?: string;
  sign: (width?: number) => Promise<string | null>;
};
export function SignedThumbnail(props: Props) {
  return <Thumbnail key={props.bucket + "/" + props.path + "/" + props.width} {...props} />;
}
function Thumbnail({ bucket, path, width, alt, className, sign }: Props) {
  const box = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [original, setOriginal] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!box.current || !("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          watcher.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, []);
  const query = useQuery({
    queryKey: ["private-thumbnail", bucket, path, original ? "original" : width],
    enabled: visible,
    queryFn: async () => {
      if (original) return sign();
      try {
        return await sign(width);
      } catch {
        return sign();
      }
    },
    staleTime: 8 * 60_000,
    retry: 1,
  });
  return (
    <span
      ref={box}
      style={{
        display: "grid",
        minWidth: 1,
        minHeight: 1,
        width: "100%",
        height: "100%",
        placeItems: "center",
        overflow: "hidden",
      }}
    >
      {query.data && !failed ? (
        <img
          src={query.data}
          alt={alt}
          className={className}
          style={{ maxWidth: "100%", maxHeight: "100%" }}
          decoding="async"
          onError={() => (original ? setFailed(true) : setOriginal(true))}
        />
      ) : (
        <ImageIcon size={20} aria-label={failed || query.isError ? "Изображение недоступно" : undefined} />
      )}
    </span>
  );
}
