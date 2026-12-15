// Photo in, raw RGB out (and back to a canvas). Decoding goes through the browser, so JPEG input is
// turned into raw pixels first: Safelight seals pixels, not the JPEG file.
export interface Raw { rgb: Uint8Array; width: number; height: number }

async function bitmap(src: Blob | string): Promise<ImageBitmap> {
  const blob = typeof src === "string" ? await (await fetch(src)).blob() : src;
  return createImageBitmap(blob, { imageOrientation: "from-image" });
}

function toRgb(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number): Uint8Array {
  const rgba = ctx.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4) { rgb[j++] = rgba[i]; rgb[j++] = rgba[i + 1]; rgb[j++] = rgba[i + 2]; }
  return rgb;
}

/** Decode and scale so the long edge is at most maxEdge. Dimensions are made a multiple of `side`. */
export async function loadPhoto(src: Blob | string, maxEdge: number, side: number): Promise<Raw & { natural: [number, number] }> {
  const bmp = await bitmap(src);
  const k = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const width = Math.floor((bmp.width * k) / side) * side, height = Math.floor((bmp.height * k) / side) * side;
  const c = new OffscreenCanvas(width, height), ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, width, height);
  return { rgb: toRgb(ctx, width, height), width, height, natural: [bmp.width, bmp.height] };
}

/** `other` scaled to cover width x height. */
export async function loadCover(src: string, width: number, height: number): Promise<Uint8Array> {
  const bmp = await bitmap(src);
  const k = Math.max(width / bmp.width, height / bmp.height), w = bmp.width * k, h = bmp.height * k;
  const c = new OffscreenCanvas(width, height), ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, (width - w) / 2, (height - h) / 2, w, h);
  return toRgb(ctx, width, height);
}

/** Copy the rectangle [x0,x1) x [y0,y1) (in fractions of the photo) from `from` into a copy of `base`. */
export function pasteRegion(base: Raw, from: Uint8Array, x0: number, y0: number): Uint8Array {
  const out = base.rgb.slice(), side0 = Math.floor(base.width * x0), top = Math.floor(base.height * y0);
  for (let y = top; y < base.height; y++) {
    const a = (y * base.width + side0) * 3, b = (y + 1) * base.width * 3;
    out.set(from.subarray(a, b), a);
  }
  return out;
}

export function rgbToImageData(rgb: Uint8Array, w: number, h: number): ImageData {
  const d = new ImageData(w, h);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { d.data[j] = rgb[i]; d.data[j + 1] = rgb[i + 1]; d.data[j + 2] = rgb[i + 2]; d.data[j + 3] = 255; }
  return d;
}
