type Context = CanvasRenderingContext2D;
type Point = [number, number];
type Shape = "box" | "bottle";

function gradient(ctx: Context, x: number, y: number, dx: number, dy: number, stops: [number, string][]) {
  const fill = ctx.createLinearGradient(x, y, x + dx, y + dy);
  for (const [position, color] of stops) fill.addColorStop(position, color);
  return fill;
}

function face(ctx: Context, points: Point[], fill: string | CanvasGradient) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// Place the unaltered print inside the physical label, even when the image and paper differ in shape.
function labelTexture(image: HTMLImageElement, ratio: number) {
  const texture = document.createElement("canvas");
  texture.width = Math.max(1, Math.round(1200 * Math.min(1, ratio)));
  texture.height = Math.max(1, Math.round(1200 * Math.min(1, 1 / ratio)));
  const ctx = texture.getContext("2d");
  if (!ctx) throw new Error("Не удалось подготовить изображение.");
  const scale = Math.min(texture.width / image.naturalWidth, texture.height / image.naturalHeight);
  const w = image.naturalWidth * scale,
    h = image.naturalHeight * scale;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, texture.width, texture.height);
  ctx.drawImage(image, (texture.width - w) / 2, (texture.height - h) / 2, w, h);
  return texture;
}

function shadow(ctx: Context, x: number, y: number, width: number, height: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(width, height);
  const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shade.addColorStop(0, "rgba(60,40,30,.33)");
  shade.addColorStop(0.52, "rgba(74,49,32,.14)");
  shade.addColorStop(1, "rgba(74,49,32,0)");
  ctx.fillStyle = shade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function box(ctx: Context, texture: HTMLCanvasElement, ratio: number, widthMm: number) {
  // The label covers the front face of a presentation box with an assumed depth of 12 mm.
  const heightMm = widthMm / ratio;
  const scale = Math.min(664 / (widthMm * 0.89 + 12 * 0.456), 550 / (heightMm * 0.984 + widthMm * 0.081 + 12 * 0.158));
  const width = widthMm * scale;
  const frontX = 0.89 * width,
    frontY = 0.081 * width,
    faceH = 0.984 * heightMm * scale;
  const sideX = 12 * scale * 0.456,
    sideY = -12 * scale * 0.158;
  const x = (900 - frontX - sideX) / 2,
    y = (760 - frontY - faceH - sideY) / 2;
  const a: Point = [x, y],
    b: Point = [x + frontX, y + frontY];
  const c: Point = [b[0], b[1] + faceH];
  const behind = ([px, py]: Point): Point => [px + sideX, py + sideY];
  shadow(ctx, 461, c[1] - frontY * 0.25 + 6, frontX * 0.68 + 21, 20 + width * 0.028);
  face(
    ctx,
    [a, behind(a), behind(b), b],
    gradient(ctx, x, y, frontX, frontY, [
      [0, "#fffdf7"],
      [1, "#d5c6b9"],
    ]),
  );
  face(
    ctx,
    [b, behind(b), behind(c), c],
    gradient(ctx, b[0], b[1], sideX, 0, [
      [0, "#cab7a7"],
      [0.16, "#f7e9dc"],
      [1, "#b49e8c"],
    ]),
  );
  ctx.save();
  ctx.transform(frontX / texture.width, frontY / texture.width, 0, faceH / texture.height, x, y);
  ctx.drawImage(texture, 0, 0);
  ctx.fillStyle = gradient(ctx, 0, 0, texture.width, texture.height * 0.25, [
    [0, "#ffffff13"],
    [0.33, "#ffffff00"],
    [1, "#3821170c"],
  ]);
  ctx.fillRect(0, 0, texture.width, texture.height);
  ctx.restore();
}

function bottle(ctx: Context, texture: HTMLCanvasElement, ratio: number, widthMm: number) {
  // A wide label wraps nearly to the rear seam; a narrow one occupies a smaller front arc.
  // A nominal 65 mm diameter grows for labels longer than one almost complete wrap.
  const radiusMm = Math.max(32.5, widthMm / (Math.PI * 1.94));
  const radius = 105,
    arc = widthMm / radiusMm;
  const labelH = (radius * arc) / ratio;
  const bodyH = Math.max(520, labelH + 250),
    scale = Math.min(1, 585 / bodyH);
  const x = 450,
    top = (760 - bodyH * scale) / 2;
  shadow(ctx, x + 5, top + bodyH * scale, radius * scale * 1.42, 18);
  ctx.save();
  ctx.translate(x, top);
  ctx.scale(scale, scale);
  const r = radius,
    h = bodyH;
  ctx.beginPath();
  ctx.moveTo(-33, 17);
  ctx.lineTo(-34, 71);
  ctx.bezierCurveTo(-38, 114, -r, 127, -r, 200);
  ctx.lineTo(-r, h - 46);
  ctx.bezierCurveTo(-r, h - 12, -89, h, -66, h);
  ctx.quadraticCurveTo(0, h + 5, 66, h);
  ctx.bezierCurveTo(89, h, r, h - 12, r, h - 46);
  ctx.lineTo(r, 200);
  ctx.bezierCurveTo(r, 127, 38, 114, 34, 71);
  ctx.lineTo(33, 17);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, -r, 0, 2 * r, 0, [
    [0, "#261713"],
    [0.08, "#543521"],
    [0.16, "#77513a"],
    [0.21, "#482917"],
    [0.45, "#311b12"],
    [0.77, "#20120f"],
    [0.92, "#4f2e21"],
    [1, "#251815"],
  ]);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = gradient(ctx, -74, 0, 32, 0, [
    [0, "#ffffff00"],
    [0.35, "#fff8df55"],
    [1, "#ffffff00"],
  ]);
  ctx.fillRect(-74, 66, 32, h - 105);
  ctx.restore();
  const labelY = 195 + (h - 240 - labelH) / 2;
  // Sample the visible curvature of the cylinder, including perspective compression near the edges.
  const half = Math.min(arc / 2, Math.PI / 2);
  const segments = 320;
  for (let i = 0; i < segments; i++) {
    const theta = -half + (2 * half * i) / segments,
      next = -half + (2 * half * (i + 1)) / segments;
    const px = r * Math.sin(theta),
      end = r * Math.sin(next);
    const sx = texture.width * (0.5 + theta / arc);
    const sw = (texture.width * (next - theta)) / arc;
    const py = labelY + Math.cos(theta) * 6;
    ctx.drawImage(texture, sx, 0, sw, texture.height, px, py, end - px + 0.3, labelH);
    ctx.fillStyle = "rgba(22,12,8," + 0.3 * (1 - Math.cos(theta)) + ")";
    ctx.fillRect(px, py, end - px + 0.1, labelH);
  }
  ctx.fillStyle = gradient(ctx, -37, 0, 74, 0, [
    [0, "#7c131c"],
    [0.21, "#e25755"],
    [0.42, "#c93639"],
    [0.85, "#a32029"],
    [1, "#701018"],
  ]);
  ctx.beginPath();
  ctx.roundRect(-37, 0, 74, 27, 5);
  ctx.fill();
  ctx.fillStyle = "#64141b60";
  for (let px = -33; px < 34; px += 4) ctx.fillRect(px, 4, 1.4, 18);
  ctx.restore();
}

export async function renderGiftMockup(
  reference: string,
  shape: Shape,
  widthMm?: number,
  heightMm?: number,
): Promise<Blob> {
  const image = new Image();
  image.src = reference;
  await image.decode();
  if ([widthMm, heightMm].some((value) => value !== undefined && (!Number.isFinite(value) || value <= 0))) {
    throw new Error("Проверьте размеры наклейки.");
  }
  const ratio = widthMm && heightMm ? widthMm / heightMm : image.naturalWidth / image.naturalHeight;
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("Проверьте размеры наклейки.");
  const texture = labelTexture(image, ratio);
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 760;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Создание мокапа недоступно.");
  drawGiftModel(ctx, texture, shape, ratio, widthMm ?? (heightMm ? heightMm * ratio : 80));
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob?.type === "image/webp" ? resolve(blob) : reject(new Error("Не удалось сохранить мокап в WebP."))),
      "image/webp",
      0.92,
    ),
  );
}

export function drawGiftModel(ctx: Context, texture: HTMLCanvasElement, shape: Shape, ratio: number, physicalWidth: number) {
  ctx.fillStyle = gradient(ctx, 0, 0, 460, 760, [
    [0, "#fffcf6"],
    [0.54, "#f5eee7"],
    [1, "#e6dcd3"],
  ]);
  ctx.fillRect(0, 0, 900, 760);

  if (shape === "bottle") bottle(ctx, texture, ratio, physicalWidth);
  else box(ctx, texture, ratio, physicalWidth);
}
