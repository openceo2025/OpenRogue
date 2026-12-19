import type { GameSnapshot } from "../core/types";

/** One low-resolution light texture follows the view. Never allocate an overlay the size of a custom floor. */
export const LIGHT_CELL = 16;
const C = LIGHT_CELL;

/** A fixed spatial pattern, not a random draw from either of the game's streams. */
function stone(x: number, y: number, floor: number): number {
  return (Math.imul(x, 211) ^ Math.imul(y, 137) ^ Math.imul(floor, 83)) >>> 0;
}

/**
 * All silhouettes, including the glow, are clipped to current sight. Only the faces adjoining
 * visible floor cast shadows. Repeated turns on the spot need no new texture upload.
 */
export function paintLight(ctx: CanvasRenderingContext2D, snapshot: GameSnapshot, left: number, top: number): void {
  const { width, height } = ctx.canvas;
  const { map, visible, floor, player } = snapshot;
  const walls = new Set(snapshot.tiles.filter((tile) => tile.blocks).map((tile) => tile.id));
  const lit = (x: number, y: number) => visible[y]?.[x] === "1";
  const wall = (x: number, y: number) => lit(x, y) && walls.has(map.cells[y][x]);
  const open = (x: number, y: number) => lit(x, y) && !walls.has(map.cells[y][x]);
  const lamps: Array<{ x: number; y: number }> = [];
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath();
  for (let row = 0; row < height / C; row++) {
    for (let col = 0; col < width / C; col++) {
      const x = left + col;
      const y = top + row;
      if (!lit(x, y)) continue;
      const px = col * C;
      const py = row * C;
      ctx.rect(px, py, C, C);
      const seed = stone(x, y, floor);
      const fill = (dx: number, dy: number, w: number, h: number, tint: string) => {
        ctx.fillStyle = tint;
        ctx.fillRect(px + dx, py + dy, w, h);
      };
      if (wall(x, y)) {
        // Cool bevels and vertical depth without touching the original workbook texture.
        fill(0, 0, C, C, "#07112b4d");
        fill(0, 0, C, 1, "#89d7ff38");
        fill(0, 1, C, 1, "#18224466");
        fill(0, 12, C, 4, "#00071e66");
        fill(0, 15, C, 1, "#040821bb");
        if (open(x, y + 1)) {
          fill(0, 2, C, 1, "#b3f0f733");
          if ((x + 3 * y + floor) % 5 === 0) lamps.push({ x: px + 8, y: py + 8 });
        } else if (open(x, y - 1)) {
          fill(0, 0, C, 1, "#a5d4eb77");
          fill(0, 5, C, 10, "#040b1c5c");
        } else if (open(x + 1, y)) {
          fill(14, 0, 2, C, "#7bb7d933");
          fill(0, 0, 6, C, "#020a2344");
        } else if (open(x - 1, y)) {
          fill(0, 0, 1, C, "#84b5c940");
          fill(10, 0, 6, C, "#020a2355");
        }
        if (!open(x, y + 1) && (open(x + 1, y) || open(x - 1, y)) && (3 * x + y + floor) % 7 === 0) {
          lamps.push({ x: px + 8, y: py + 8 });
        }
        if (seed % 5 === 0) fill(2, 6, 3, 1, "#85aebb42");
      } else {
        fill(0, 0, C, C, ["#09152b15", "#16172a22", "#020e2930", "#14294722"][seed % 4]);
        if (wall(x, y - 1)) {
          fill(0, 0, C, 7, "#0007223d");
          fill(0, 0, C, 4, "#01091f69");
          fill(0, 0, C, 1, "#020419a3");
        }
        if (wall(x - 1, y)) {
          fill(0, 0, 4, C, "#01091e4d");
          fill(0, 0, 2, C, "#060b2466");
        }
        if (wall(x + 1, y)) fill(14, 0, 2, C, "#0b112851");
        if (wall(x, y + 1)) fill(0, 14, C, 2, "#02081a66");
      }
    }
  }
  ctx.clip();
  const px = (player.position.x - left + 0.5) * C;
  const py = (player.position.y - top + 0.5) * C;
  const shade = ctx.createRadialGradient(px, py, 0, px, py, C * 8.75);
  shade.addColorStop(0, "#ffd39045");
  shade.addColorStop(0.25, "#e1945e10");
  shade.addColorStop(0.52, "#0d173326");
  shade.addColorStop(1, "#020820ad");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  for (const { x, y } of lamps) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, C * 2.4);
    glow.addColorStop(0, "#ffcb61bf");
    glow.addColorStop(0.2, "#ed80295e");
    glow.addColorStop(1, "#ff691200");
    ctx.fillStyle = glow;
    ctx.fillRect(x - C * 3, y - C * 3, C * 6, C * 6);
    ctx.fillStyle = "#23223b";
    ctx.fillRect(x - 1, y, 2, 6);
    ctx.fillRect(x - 3, y + 1, 6, 1);
    ctx.fillStyle = "#ff9747";
    ctx.fillRect(x - 2, y - 2, 4, 3);
    ctx.fillRect(x - 1, y - 5, 1, 4);
    ctx.fillStyle = "#fff89a";
    ctx.fillRect(x - 1, y - 2, 2, 3);
    ctx.fillRect(x, y - 3, 1, 1);
    ctx.fillRect(x + 2, y - 5, 1, 1);
  }
  ctx.restore();
}
