import { framesPerFacing } from "../core/directionalArt";
import type { ContentPack, PixelArt } from "../core/types";

export type ArtRole = "player" | "enemy" | "item" | "tile";

/** A question mark drawn for records whose sheet has no pixel art. */
const PLACEHOLDER_ROWS = [
  "................",
  "................",
  ".....kkkkkk.....",
  "....kssssssk....",
  "...kssmkkmssk...",
  "...kssk..kssk...",
  "....kk..kssk....",
  ".......kssk.....",
  "......kssk......",
  "......kssk......",
  "......kkkk......",
  "................",
  "......kkkk......",
  "......kssk......",
  "......kkkk......",
  "................",
];
const PLACEHOLDER_KEYS = ["k", "s", "m", "d"];
const PLACEHOLDER_PALETTE = ["#1a1c2c", "#c9d1d9", "#566c86", "#2b3040"];

/** Turns workbook pixel art into canvases and CSS sprites, and supplies placeholder art. */
export class ArtLibrary {
  private readonly placeholders = new Map<ArtRole, PixelArt>();
  private readonly urls = new Map<PixelArt, string>();

  constructor(private readonly pack: ContentPack) {}

  placeholder(role: ArtRole): PixelArt {
    let art = this.placeholders.get(role);
    if (!art) {
      const fill = role === "tile" ? PLACEHOLDER_KEYS.indexOf("d") + 1 : 0;
      art = {
        size: 16,
        frameRate: 1,
        palette: PLACEHOLDER_PALETTE,
        frames: [PLACEHOLDER_ROWS.map((row) => [...row].map((key) => (key === "." ? fill : PLACEHOLDER_KEYS.indexOf(key) + 1)))],
      };
      this.placeholders.set(role, art);
    }
    return art;
  }

  art(artKey: string | undefined, role: ArtRole): PixelArt {
    return (artKey !== undefined && this.pack.art[artKey]) || this.placeholder(role);
  }

  /** Every frame side by side on one canvas, one pixel per art pixel. */
  strip(art: PixelArt): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = art.size * art.frames.length;
    canvas.height = art.size;
    const context = canvas.getContext("2d");
    if (!context) return canvas;
    const image = context.createImageData(canvas.width, canvas.height);
    const colors = art.palette.map((hex) => [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)));
    art.frames.forEach((frame, index) =>
      frame.forEach((row, y) =>
        row.forEach((pixel, x) => {
          if (pixel === 0) return;
          const [red, green, blue] = colors[pixel - 1];
          const offset = (y * canvas.width + index * art.size + x) * 4;
          image.data[offset] = red;
          image.data[offset + 1] = green;
          image.data[offset + 2] = blue;
          image.data[offset + 3] = 255;
        }),
      ),
    );
    context.putImageData(image, 0, 0);
    return canvas;
  }

  /** An inline element showing the art at a CSS size, animated with CSS steps when it has several frames. */
  spriteHtml(artKey: string | undefined, role: ArtRole, size: number): string {
    const art = this.art(artKey, role);
    let url = this.urls.get(art);
    if (!url) {
      const front = art.directions ? { ...art, frames: art.frames.slice(0, framesPerFacing(art)) } : art;
      url = this.strip(front).toDataURL("image/png");
      this.urls.set(art, url);
    }
    const frames = framesPerFacing(art);
    const style = `--px:${size}px;--frames:${frames};--duration:${(frames / art.frameRate).toFixed(3)}s;background-image:url(${url})`;
    return `<span class="sprite${frames > 1 ? " animated" : ""}" style="${style}" aria-hidden="true"></span>`;
  }
}
