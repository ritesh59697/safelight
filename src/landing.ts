// The picture on the landing page: the real sample photo as the client sees it, a smoothed mosaic with
// a patch of opened tiles. Drawn from the photo, not a mock-up.
import { config } from "./config";
import { $ } from "./state";

export async function drawHero() {
  const canvas = $<HTMLCanvasElement>("hero"), side = config.tileSide;
  const bmp = await createImageBitmap(await (await fetch(`${import.meta.env.BASE_URL}hero.jpg`)).blob());
  const cols = Math.floor(bmp.width / side), rows = Math.floor(bmp.height / side), w = cols * side, h = rows * side;
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const small = new OffscreenCanvas(cols, rows);
  small.getContext("2d")!.drawImage(bmp, 0, 0, w, h, 0, 0, cols, rows);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, w, h);
  // Tiles the client has opened: a patch around the peak and a strip along the shore.
  const open = (cx: number, cy: number, r: number) => {
    let n = 0;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++)
      if (Math.hypot(x - cx, (y - cy) * 1.15) <= r) { ctx.drawImage(bmp, x * side, y * side, side, side, x * side, y * side, side, side); n++; }
    return n;
  };
  const opened = open(cols * 0.46, rows * 0.4, rows * 0.3) + open(cols * 0.8, rows * 0.78, rows * 0.1);
  $("heroEdge").innerHTML = `<span>${opened.toLocaleString()} OF ${(cols * rows).toLocaleString()} TILES OPEN</span><span>EVERY OPEN TILE CHECKED</span><span>${w} x ${h} PX</span>`;
}
