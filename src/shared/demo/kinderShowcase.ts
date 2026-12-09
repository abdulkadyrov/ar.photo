export const kinderShowcase = {
  slug: "kinder-example",
  image: "demo/kinder/front.jpg",
  video: "demo/kinder/catalog.mp4",
  target: "demo/kinder/front.mind",
  width: 1200,
  height: 635,
} as const;

export const isPublicShowcase = (slug: string | undefined) => slug === "example" || slug === kinderShowcase.slug;
