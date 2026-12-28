import { frameLabel, framesPerFacing } from "../core/directionalArt";
import { isArrow, type PadKey } from "./pad";
import { MAX_ART_FRAMES } from "../core/workbook/records";
import type { Drawing } from "../core/workbook/edit";
import { escapeHtml as h } from "./hud";
import { optionList } from "./studioFields";

/** The workbook stores one shared palette; the editor never silently adds or rewrites palette colors. */
export class StudioArt {
  private frame = 0;
  private padEditing = false;
  private history: { drawing: Drawing; frame: number }[] = [];
  private pen: string | undefined;
  private cursor = { x: 0, y: 0 };
  private last?: { x: number; y: number };
  private canvas!: HTMLCanvasElement;
  private drawing: Drawing;
  private readonly palette: ReadonlyMap<string, string>;

  constructor(
    private readonly root: HTMLElement,
    drawing: Drawing,
    palette: ReadonlyMap<string, string>,
    private readonly changed: (drawing: Drawing) => void,
  ) {
    this.drawing = structuredClone(drawing);
    this.palette = palette;
    this.pen = palette.has("w") ? "w" : [...palette.keys()].at(-1);
    this.render();
  }

  get canvasNode(){return this.canvas;}
  get editingWithPad(){return this.padEditing;}
  pad(key:PadKey):boolean{
    if(!this.padEditing){
      if(document.activeElement!==this.canvas||key!=="a")return false;
      this.padEditing=true; this.canvas.closest(".st-pixels")?.classList.add("pad-editing");this.paint();
      return true;
    }
    if(key==="start")return false;
    if(key==="b"){this.padEditing=false;this.canvas.closest(".st-pixels")?.classList.remove("pad-editing");this.paint();return true;}
    if(isArrow(key)){
      const [x,y]={left:[-1,0],right:[1,0],up:[0,-1],down:[0,1]}[key];
      const n=this.drawing.size;
      this.cursor={x:(this.cursor.x+x+n)%n,y:(this.cursor.y+y+n)%n};
      this.paint();
    }else if(key==="a"||key==="y"){
      this.remember();const pen=this.pen;
      if(key==="y")this.pen=undefined;
      this.last=undefined;this.stroke(this.cursor);this.last=undefined;this.pen=pen;
    }else if(key==="x")this.undo();
    else if(key==="l"||key==="r"){
      const keys=[undefined,...this.palette.keys()];
      const i=keys.indexOf(this.pen);
      this.pen=keys[(i+(key==="l"?keys.length-1:1))%keys.length];
      this.showPen();
    }
    return true;
  }

  private remember(): void {
    this.history.push({ drawing: structuredClone(this.drawing), frame: this.frame });
    if (this.history.length > 36) this.history.shift();
  }

  private undo(): void {
    const previous = this.history.pop();
    if (!previous) return;
    this.drawing = previous.drawing;
    this.frame = previous.frame;
    this.changed(this.drawing);
    this.render();
    this.canvas.focus({ preventScroll: true });
  }

  private showPen():void{
    for(const button of this.root.querySelectorAll<HTMLButtonElement>("[data-color]"))button.setAttribute("aria-pressed",String((button.dataset.color||undefined)===this.pen));
    const active=this.root.querySelector<HTMLElement>(".st-pen-color");
    if(active) active.textContent=this.pen ? "色 "+this.palette.get(this.pen) : "消しゴム";
  }

  private render(): void {
    const { drawing, palette } = this;
    this.root.innerHTML = `<div class="st-art-tools">
      <label>コマ
        <select data-art="frame" aria-label="編集するコマ">
          ${optionList(drawing.frames.map((_, i) => [i, frameLabel(drawing, i)]), this.frame)}
        </select>
      </label>
      <button type="button" data-art="duplicate"${drawing.frames.length >= MAX_ART_FRAMES ? " disabled" : ""}>${drawing.directions ? "全方向で複製" : "コマを複製"}</button>
      <button type="button" data-art="delete"${framesPerFacing(drawing) <= 1 ? " disabled" : ""}>${drawing.directions ? "全方向で削除" : "このコマを削除"}</button>
      <button type="button" data-art="undo">一手戻す</button>
    </div>
    <div class="st-pixels${this.padEditing?" pad-editing":""}">
      <canvas class="st-canvas" width="${drawing.size * 12}" height="${drawing.size * 12}" tabindex="0"
        aria-label="ドット絵。ドラッグで描くか、矢印で場所を選びスペースで塗る"></canvas>
      <div class="st-palette" aria-label="ペンの色">${[["", ""], ...palette].map(([key, color]) =>
        `<button type="button" data-color="${h(key)}" aria-label="${key ? `色 ${h(color)}` : "消しゴム"}"
          aria-pressed="${key === (this.pen ?? "")}"${key ? ` style="--swatch:${h(color)}"` : ""}>${key ? "" : "×"}</button>`).join("")}</div>
    </div>
    <p class="st-help">${drawing.size}×${drawing.size}。Aで描画モード、Bで戻る。描画中はA 塗る・Y 消す・X 一手戻す・L/R 色。</p><p class="st-pen-color" aria-live="polite"></p>`;
    this.canvas = this.root.querySelector("canvas")!;
    this.root.querySelector("[data-art=undo]")!.addEventListener("click",()=>this.undo());
    this.showPen();
    this.root.querySelector("[data-art=frame]")!.addEventListener("change", (event) => {
      this.frame = Number((event.target as HTMLSelectElement).value);
      this.paint();
    });
    this.root.querySelector("[data-art=duplicate]")!.addEventListener("click", () => {
      if (this.drawing.frames.length === MAX_ART_FRAMES) return;
      this.remember();
      if (this.drawing.directions) {
        this.drawing.frames = this.drawing.frames.flatMap(frame => [frame, structuredClone(frame)]);
        this.frame = this.frame * 2 + 1;
      } else {
        this.drawing.frames.splice(this.frame + 1, 0, structuredClone(this.drawing.frames[this.frame]));
        this.frame++;
      }
      this.changed(this.drawing);
      this.render();
      this.root.querySelector<HTMLElement>("[data-art=frame]")?.focus();
    });
    this.root.querySelector("[data-art=delete]")!.addEventListener("click", () => {
      if (framesPerFacing(this.drawing) <= 1) return;
      this.remember();
      if (this.drawing.directions) {
        this.drawing.frames = this.drawing.frames.filter((_, index) => index % 2 !== this.frame % 2);
        this.frame = Math.floor(this.frame / 2);
      } else {
        this.drawing.frames.splice(this.frame, 1);
        this.frame = Math.min(this.frame, this.drawing.frames.length - 1);
      }
      this.changed(this.drawing);
      this.render();
      this.root.querySelector<HTMLElement>("[data-art=frame]")?.focus();
    });
    for (const swatch of this.root.querySelectorAll<HTMLButtonElement>("[data-color]")) swatch.addEventListener("click", () => {
      this.pen = swatch.dataset.color || undefined;
      this.showPen();
    });
    this.canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      this.canvas.setPointerCapture(event.pointerId);
      this.remember();
      const cell = this.cell(event);
      if (cell) this.stroke(cell);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!this.last || !event.isPrimary) return;
      const cell = this.cell(event);
      if (cell) this.stroke(cell);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) this.canvas.addEventListener(type, () => { this.last = undefined; });
    this.canvas.addEventListener("keydown", (event) => {
      const delta = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
      if (delta) {
        this.cursor.x = Math.max(0, Math.min(drawing.size - 1, this.cursor.x + delta[0]));
        this.cursor.y = Math.max(0, Math.min(drawing.size - 1, this.cursor.y + delta[1]));
        this.paint();
      } else if (event.code === "Space") {
        this.remember();this.stroke(this.cursor);
        this.last = undefined;
      } else return;
      event.preventDefault();
    });
    this.canvas.addEventListener("focus", () => this.paint());
    this.canvas.addEventListener("blur", () => this.paint());
    this.paint();
  }

  private cell(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX - rect.left) / rect.width * this.drawing.size);
    const y = Math.floor((event.clientY - rect.top) / rect.height * this.drawing.size);
    return x >= 0 && x < this.drawing.size && y >= 0 && y < this.drawing.size ? { x, y } : undefined;
  }

  /** Interpolate across gaps between pointer events while dragging quickly. */
  private stroke(to: { x: number; y: number }): void {
    const from = this.last ?? to;
    const frame = this.drawing.frames[this.frame];
    const n = Math.max(1, Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    let dirty = false;
    for (let i = 0; i <= n; i++) {
      const x = Math.round(from.x + (to.x - from.x) * i / n);
      const y = Math.round(from.y + (to.y - from.y) * i / n);
      if (frame[y][x] !== this.pen) {
        frame[y][x] = this.pen;
        dirty = true;
      }
    }
    this.last = { ...to };
    this.cursor = { ...to };
    if (dirty) this.changed(this.drawing);
    this.paint();
  }

  private paint(): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = this.canvas;
    const px = width / this.drawing.size;
    ctx.clearRect(0, 0, width, height);
    this.drawing.frames[this.frame].forEach((row, y) => row.forEach((key, x) => {
      ctx.fillStyle = key ? (this.palette.get(key) ?? "#ff00f0") : (x + y) % 2 ? "#192b3c" : "#25394b";
      ctx.fillRect(x * px, y * px, px - 1, px - 1);
    }));
    if (this.padEditing || document.activeElement === this.canvas) {
      ctx.strokeStyle = "#fff3c2";
      ctx.lineWidth = 2;
      ctx.strokeRect(this.cursor.x * px + 1, this.cursor.y * px + 1, px - 3, px - 3);
    }
  }
}
