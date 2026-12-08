/**
 * The graph page's infinite dot grid, behind the world. Dots sit on world coordinates, one level every LEVEL_RATIO×
 * in spacing, each a subset of the finer one. A dot's size follows its level's on-screen spacing, so coarser levels
 * read as bigger dots with the finer ones between them. Zooming in spreads and grows every level, and the next finer
 * level fades in between; zooming out folds it away again. Drawn on a <canvas>, once per frame at most. Each level is
 * one fill with a repeating one-dot tile rather than a path of dots (a dense level is tens of thousands of dots);
 * only levels too coarse for a tile (a handful of dots) are drawn dot by dot.
 */

const BASE_SPACING = 8; // world units of the finest level
const LEVEL_RATIO = 4;
const FADE_FROM = 6; // screen px: a level starts appearing here
const FADE_TO = 16; // ...and is fully drawn here
const RADIUS_MIN = 0.4; // screen px
const RADIUS_MAX = 1.25;
const RADIUS_PER_PX = 1 / 64; // radius growth per screen px of spacing
const TILE_MAX = 512; // device px: coarser levels are drawn dot by dot

export interface GridCamera {
  x: number;
  y: number;
  scale: number;
}

export interface DotGrid {
  /** Draw the grid for the camera (at the next frame). */
  draw(cam: GridCamera): void;
  /** Stop following the window and the palette. */
  dispose(): void;
}

/** Mount a grid in `viewport`, drawn in the colour `readColor` answers. It is read again whenever an attribute of
 * `<html>` changes (the theme flips there). */
export function mountDotGrid(viewport: HTMLElement, readColor: () => string): DotGrid {
  const canvas = document.createElement("canvas");
  canvas.className = "eg-grid";
  viewport.prepend(canvas);
  const ctx = canvas.getContext("2d")!;
  let color = readColor();
  let last: GridCamera = { x: 0, y: 0, scale: 1 };
  let pending: number | null = null;

  const paint = () => {
    pending = null;
    const dpr = window.devicePixelRatio;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color;
    const { x: camX, y: camY, scale } = last;
    // Finest level whose spacing is at least FADE_FROM on screen.
    let spacing = BASE_SPACING;
    while (spacing * scale < FADE_FROM) spacing *= LEVEL_RATIO;
    for (; spacing * scale <= Math.max(w, h); spacing *= LEVEL_RATIO) {
      const step = spacing * scale;
      const fade = Math.min(1, Math.max(0, (step - FADE_FROM) / (FADE_TO - FADE_FROM)));
      const radius = Math.min(RADIUS_MAX, RADIUS_MIN + step * RADIUS_PER_PX);
      ctx.globalAlpha = fade * fade * (3 - 2 * fade); // smoothstep
      // Screen offset of the grid within one step, in [0, step).
      const offX = camX - Math.floor(camX / step) * step;
      const offY = camY - Math.floor(camY / step) * step;
      const tileSize = Math.ceil(step * dpr);
      if (tileSize <= TILE_MAX) {
        const pattern = ctx.createPattern(dotTile(tileSize, radius * dpr), "repeat")!;
        // The tile holds its dot at its centre; map tile space onto one grid cell (device px to CSS px) centred on a
        // grid point.
        pattern.setTransform(new DOMMatrix().translate(offX - step / 2, offY - step / 2).scale(step / tileSize));
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = color;
        continue;
      }
      ctx.beginPath();
      for (let sy = offY - step; sy < h + step; sy += step) {
        for (let sx = offX - step; sx < w + step; sx += step) {
          ctx.moveTo(sx + radius, sy);
          ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  // One-dot tiles, keyed by size and radius. Panning reuses them; a zoom makes new ones, so the cache is dropped
  // wholesale once it grows.
  const tiles = new Map<string, HTMLCanvasElement>();
  const dotTile = (size: number, radius: number) => {
    const key = `${size}:${radius.toFixed(2)}`;
    let tile = tiles.get(key);
    if (tile) return tile;
    if (tiles.size > 64) tiles.clear();
    tile = document.createElement("canvas");
    tile.width = size;
    tile.height = size;
    const tctx = tile.getContext("2d")!;
    tctx.fillStyle = color;
    tctx.beginPath();
    tctx.arc(size / 2, size / 2, radius, 0, Math.PI * 2);
    tctx.fill();
    tiles.set(key, tile);
    return tile;
  };

  const schedule = () => {
    if (pending === null) pending = requestAnimationFrame(paint);
  };
  addEventListener("resize", schedule);
  // Redrawn at once on a palette flip rather than at the next frame, so a view transition's picture has the new dots.
  const watch = new MutationObserver(() => {
    const next = readColor();
    if (next === color) return;
    color = next;
    tiles.clear();
    if (pending !== null) cancelAnimationFrame(pending);
    paint();
  });
  watch.observe(document.documentElement, { attributes: true });
  return {
    draw(cam) {
      last = { ...cam };
      schedule();
    },
    dispose() {
      removeEventListener("resize", schedule);
      watch.disconnect();
      if (pending !== null) cancelAnimationFrame(pending);
      canvas.remove();
    },
  };
}
