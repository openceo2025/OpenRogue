import type { LoadedGameContent } from "../core/content";
import { describeClause, GROUPS, readProgram, ROLES } from "../core/adventure";
import { resolveName } from "../core/expedition";
import { previewSpell } from "../scene/spellArt";
import { blockAction, blockChange } from "./studioBlocks";
import { commitRecord, copyTargets, editableDrawing, entityCells, exportProject, nextFree, numberOf, startProject, STUDIO_FILE_BYTES, StudioIssue, trialContent, type Project, type RecordEdit, type StudioSources, type Trial } from "../core/studio";
import type { EntityDefinition, EntityKind } from "../core/types";
import type { Drawing } from "../core/workbook/edit";
import { recordId } from "../core/workbook/records";
import { ArtLibrary } from "./art";
import { escapeHtml as h } from "./hud";
import { pictureHtml } from "./portrait";
import { importPicture } from "./pictureImport";
import { StudioArt } from "./studioArt";
import { fieldValue, KINDS, optionList, recordForm, techniquePreview, updateField } from "./studioFields";
import {emptyScore,readScore,type Score} from "../core/score";
import {isArrow,padFocus,PAD_EVENT,PAD_STATUS,steerFocus,type PadKey} from "./pad";
import {PadForm} from "./padForm";
import {StudioExtras,type ExtraPane} from "./studioExtras";
import "./studio.css";
import "./studioPad.css";

const DRAFT_KEY = "open-rogue.studio.project.v2";
const LEGACY_KEY = "open-rogue.studio.workbook.v1";
const KIND_LIST = Object.keys(KINDS) as EntityKind[];
const SEED_MAX = 4294967295;
const MAX_BUNDLE=4_300_000;
type Pane="records"|"trial"|ExtraPane;
const PAGES: Record<Pane,string>={records:"キャラ・道具",tiles:"タイル",story:"会話・配置",floors:"出現",music:"作曲",trial:"試遊"};
function unpack(text: string): { workbook:string; score:Score }{
  if(!text.trimStart().startsWith("{"))return {workbook:text,score:emptyScore()};
  if(text.length>MAX_BUNDLE)throw new StudioIssue("作品データが大きすぎます。");
  const value=JSON.parse(text);
  if(!value||value.format!=="open-rogue-studio"||value.version!==1||typeof value.workbook!=="string")throw new StudioIssue("OpenRogue工房の作品ファイルではありません。");
  return {workbook:value.workbook,score:readScore(value.score)};
}

interface Editing extends RecordEdit {
  artSource: string;
  added: boolean;
  artOpen: boolean;
}

type Note = { text: string; bad?: boolean; details?: string[] };

/** Native dialog keeps game shortcuts and focus out of the editor. All mutations are committed to a local FODS copy. */
export class Studio {
  private readonly dialog = document.createElement("dialog");
  private project: Project;
  private library: ArtLibrary;
  private current: Editing;
  private trial: Trial;
  private dirty = false;
  private pane: Pane = "records";
  private score=emptyScore();
  private readonly extras:StudioExtras;
  private readonly padForm=new PadForm(this.dialog);
  private padMode=false;
  private padConnected=false;
  private recordArt?:StudioArt;
  private search = "";
  private stored: string | null = null;
  private storageOk = true;
  private storageConflict = false;
  private importing = false;
  private note: Note = { text: "変更は工房だけに保存されます。通常の冒険には反映されません。" };

  constructor(
    sources: StudioSources,
    private readonly launch: (content: LoadedGameContent, trial: Trial) => void,
  ) {
    let previous:string|null=null;
    try {
      this.stored = localStorage.getItem(DRAFT_KEY);
      // Copy on first save instead of replacing the old editor's workbook.
      previous = this.stored ?? localStorage.getItem(LEGACY_KEY);
    } catch { this.storageOk = false; }
    try {
      const opened=previous===null?undefined:unpack(previous);
      this.project = startProject(sources, opened?.workbook);
      if(opened)this.score=opened.score;
    } catch (error) {
      this.project = startProject({ ...sources, override: undefined });
      this.note = this.errorNote(error, "読み込めない工房データがあり、空の工房を開きました。ファイルを読み直すまで元の下書きは変更しません。");
    }
    this.library = new ArtLibrary(this.project.content.catalog.pack);
    const choose = (kind: EntityKind) => this.entities(kind)[0]?.id ?? recordId(kind, 1);
    const { scenarios, pack } = this.project.content.catalog;
    const player = scenarios.get(pack.entryScenarioId)?.playerDefinitionId ?? choose("player");
    this.trial = { player, enemy: choose("enemy"), item: choose("item"), seed: 42 };
    this.current = this.editing(player);
    this.extras=new StudioExtras(this.dialog,{
      project:()=>this.project,trial:()=>({...this.trial}),commit:p=>this.persist(p),
      notice:(text,bad)=>this.announce({text,bad}),score:()=>this.score,
      saveScore:score=>{this.score=score;this.persist(this.project);this.announce({text:this.storageOk?"BGMを保存しました。試遊に反映されます。":this.storageNotice()});},
      audition:trial=>this.launchTrial(trial),
    });
    window.addEventListener(PAD_STATUS,event=>{
      this.padConnected=Boolean((event as CustomEvent).detail);
      this.padHelp();
    });
    window.addEventListener(PAD_EVENT,event=>{if(this.isOpen)this.onPad((event as CustomEvent<PadKey>).detail);});
    this.dialog.addEventListener("pointerdown",()=>{this.padMode=false;this.dialog.classList.remove("using-pad");});
    this.dialog.id = "creator-studio";
    this.dialog.setAttribute("aria-labelledby", "creator-title");
    this.dialog.lang = "ja";
    document.body.append(this.dialog);
    this.dialog.addEventListener("click", (event) => this.action(event));
    this.dialog.addEventListener("input", (event) => this.input(event));
    this.dialog.addEventListener("change", (event) => this.change(event));
    this.dialog.addEventListener("submit", (event) => this.submit(event));
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      if(this.padForm.open)this.padForm.close(false);else this.close();
    });
    window.addEventListener("beforeunload", (event) => {
      if (!this.dirty && !this.extras.dirty && this.storageOk) return;
      if (!this.dirty && !this.extras.dirty && !this.project.content.report.overrides.length) return;
      event.preventDefault();
      event.returnValue = true;
    });
  }

  get isOpen(): boolean { return this.dialog.open; }

  open(id?:string): void {
    if (this.dialog.open) return;
    // A title-screen shortcut must never replace an unfinished record or a draft drawing.
    if(id && !this.dirty) {
      const e=this.project.content.catalog.entities.get(id);
      if(e) {
        this.extras.close();
        this.pane="records";
        this.current=this.editing(id);
        this.trial[e.kind]=id;
        this.search=this.numberLabel(numberOf(id));
      } else if(this.project.content.catalog.pack.music?.some(t=>t.id===id)) {
        this.pane="music";
        this.extras.switchSong(numberOf(id));
      }
    }
    this.render();
    this.dialog.showModal();
    if (id && this.dirty) this.announce({text:"未保存の編集を開きました。別の番号に移る前に、保存するか変更を戻してください。"});
    this.dialog.querySelector<HTMLElement>("#creator-title")?.focus();
  }

  private close(): void {
    // Closing doesn't discard in-memory edits; reopen this same editor without disturbing the normal game.
    if (this.importing || !this.extras.flush()) return;
    this.padForm.close(false);
    this.extras.close();
    this.dialog.close();
  }

  private entities(kind: EntityKind): EntityDefinition[] {
    return [...this.project.content.catalog.entities.values()].filter((e) => e.kind === kind &&
      this.project.occupied[kind].has(numberOf(e.id)));
  }

  private editing(id: string): Editing {
    const entity = this.project.content.catalog.entities.get(id);
    if (!entity) throw new StudioIssue("編集できるレコードが見つかりません。");
    return { kind: entity.kind, number: numberOf(id), cells: entityCells(entity), artSource: id, added: false, artOpen: false };
  }

  private numberLabel(n: number): string { return `#${String(n).padStart(3, "0")}`; }

  private errorNote(error: unknown, text?: string): Note {
    return {
      text: text ?? (error instanceof StudioIssue ? error.message : "変更を処理できませんでした。"),
      bad: true,
      details: text && error instanceof StudioIssue ? [error.message, ...error.details] :
        error instanceof StudioIssue ? error.details : [error instanceof Error ? error.message : String(error)],
    };
  }

  private announce(note: Note): void {
    this.note = note;
    this.renderNote();
  }

  private renderNote(): void {
    const status = this.dialog.querySelector<HTMLElement>(".st-notice");
    if (!status) return;
    status.classList.toggle("error", !!this.note.bad);
    status.innerHTML = `<strong>${h(this.note.text)}</strong>${
      this.note.details?.length ? `<details><summary>詳しい内容（${this.note.details.length}件）</summary>
        <ul>${this.note.details.map((detail) => `<li>${h(detail)}</li>`).join("")}</ul></details>` : ""
    }`;
  }

  private render(): void {
    const { pane } = this;
    this.dialog.innerHTML = `<div class="st-shell">
      <header class="st-header">
        <div><p>OPEN ROGUE <span>／</span> CREATOR STUDIO</p><h1 id="creator-title" tabindex="-1">エディット工房</h1></div>
        <div class="st-header-actions">
          <button type="button" class="st-quiet" data-studio="import-trigger">読込 <span>.fods</span></button>
          <button type="button" class="st-quiet" data-studio="export">書出 <span>.fods</span></button>
          <button type="button" class="st-quiet" data-studio="bundle">作品 <span>保存</span></button>
          <button type="button" data-studio="close">タイトルへ</button>
          <input type="file" id="studio-import" accept=".fods,.json,application/vnd.oasis.opendocument.spreadsheet-flat-xml,application/json" hidden>
        </div>
      </header>
      <div class="st-toolbar">
        <div class="st-step" aria-label="工房の画面">
          ${(Object.keys(PAGES) as Pane[]).map((page,i)=>`<button type="button" data-studio="${page}" aria-pressed="${pane===page}"><b>0${i+1}</b> ${PAGES[page]}</button>`).join("")}
        </div>

      </div>
      <div id="studio-pad-help" aria-live="polite"></div>
      <div class="st-notice" role="status" aria-live="polite"></div>
      <div class="st-scroll">
        ${pane === "records" ? this.recordsHtml() : pane==="trial"?this.trialHtml():'<div id="studio-extra"></div>'}
      </div>
      ${pane === "records" ? `<div class="st-save">
        <button type="button" class="st-quiet" data-studio="undo"${this.dirty ? "" : " disabled"}>未保存の変更を戻す</button>
        <button type="submit" form="studio-edit-form" class="st-primary">${this.current.added ? "新しいレコードを保存" : "変更を保存"}</button>
      </div>` : ""}
    </div>`;
    this.renderNote();
    if (pane === "records") {
      this.renderList();
      this.renderRecord();
    }else if(pane!=="trial")this.extras.refresh(pane);
    this.padHelp();
  }

  private padHelp():void {
    const node=this.dialog.querySelector("#studio-pad-help");
    if(!node)return;
    node.textContent=this.padConnected||this.padMode
      ? "十字キー 選ぶ　A 決定／編集　B 戻る　X 取り消し　L/R 画面切替　START 保存"
      : "ゲームパッド対応。接続してボタンを押すと使えます。";
  }

  private onPad(key:PadKey):void {
    if(this.importing)return;
    this.padMode=true;
    this.dialog.classList.add("using-pad");
    if(this.padForm.open){this.padForm.key(key);return;}
    if(this.pane==="records"&&this.recordArt?.canvasNode.isConnected&&this.recordArt.pad(key))return;
    if(this.extras.pad(key))return;
    if(isArrow(key)){steerFocus(this.dialog,key);return;}
    if(key==="b"){
      if(this.pane!=="records")this.changePane("records");
      else this.close();
      return;
    }
    if(key==="x"&&this.pane==="records"&&this.dirty){this.undoRecord();return;}
    if(key==="l"||key==="r"){
      const pages=Object.keys(PAGES) as Pane[];
      const i=pages.indexOf(this.pane);
      if(!this.dirty||this.save())this.changePane(pages[(i+(key==="l"?pages.length-1:1))%pages.length]);
      return;
    }
    if(key==="y"&&this.recordArt?.canvasNode.isConnected){padFocus(this.dialog,this.recordArt.canvasNode);return;}
    if(key==="start"&&this.pane==="records"){if(this.dirty)this.save();else this.changePane("trial");return;}
    if(key==="start"&&this.pane==="trial"){this.dialog.querySelector<HTMLFormElement>("#studio-trial-form")?.requestSubmit();return;}
    if(key!=="a")return;
    const active=document.activeElement;
    if(!(active instanceof HTMLElement)||!this.dialog.contains(active)||active.id==="creator-title"){
      padFocus(this.dialog,this.dialog.querySelector('[data-studio="records"]')??undefined);
    }else if(active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement && ["number","text","search"].includes(active.type)){
      this.padForm.begin(active);
    }else{
      const retained=active.dataset.studio;
      active.click();
      if(this.isOpen&&!this.dialog.contains(document.activeElement))padFocus(this.dialog,
        retained?this.dialog.querySelector(`[data-studio="${retained}"]`)??undefined:undefined);
    }
  }

  private recordLabel(entity: EntityDefinition): string {
    const { person } = entity;
    const form = person?.sex ? `（${person.sex === "male" ? "男" : "女"}・形態${person.rank}）` : "";
    return `${this.numberLabel(numberOf(entity.id))} ${resolveName(this.project.content.catalog, entity)}${form}`;
  }

  private recordsHtml(): string {
    const { kind, number } = this.current;
    const to = nextFree(this.project,kind,number);
    const options = copyTargets(this.project,kind,number).map(e=> [numberOf(e.id),this.recordLabel(e)] as const);
    return `<div class="st-workspace">
      <aside class="st-library" aria-label="レコード一覧">
        <div class="st-kinds" aria-label="レコードの種類">
          ${KIND_LIST.map((kind) => `<button type="button" data-studio="kind" data-kind="${kind}"
            aria-pressed="${kind === this.current.kind}">${KINDS[kind]}</button>`).join("")}
        </div>
        <label class="st-search"><span>名前・番号から探す</span><input aria-label="名前・番号から探す" id="studio-search" type="search" value="${h(this.search)}" autocomplete="off" placeholder="例：スライム"></label>
        <div class="st-list" id="studio-list"></div>
        <label class="st-field st-destination"><span>複製先（未編集の基本データ）</span>
          <select id="studio-copy-to">${optionList(options,to)}</select>
        </label>
        <button type="button" class="st-copy" data-studio="clone"${to === undefined ? " disabled" : ""}>
          選んだ番号へ複製
        </button>
      </aside>
      <div class="st-record" id="studio-record"></div>
    </div>`;
  }

  private renderList(): void {
    const slot = this.dialog.querySelector("#studio-list");
    if (!slot) return;
    const current = this.current;
    const normal = (text: string) => text.normalize("NFKC").toLocaleLowerCase("ja");
    const filter = normal(this.search.trim());
    const ids = new Set(this.project.content.report.overrides);
    const list = this.entities(current.kind).filter((entity) => {
      if (!filter) return true;
      const { person, item, monster } = entity;
      const terms = [this.recordLabel(entity), numberOf(entity.id), entity.name, person?.job, person?.role,
        person?.role && ROLES[person.role], monster?.family, item?.group && GROUPS[item.group]];
      return normal(terms.join(" ")).includes(filter);
    });
    slot.innerHTML = list.length ? list.map((e) => {
      const n = numberOf(e.id);
      const active = !current.added && current.number === n;
      return `<button type="button" data-studio="record" data-id="${e.id}" aria-pressed="${active}" class="st-row">
        <span class="st-icon">${this.library.spriteHtml(e.artKey, e.kind, 36)}</span>
        <span class="st-row-text"><small>${this.numberLabel(n)}${e.person?.sex ? (e.person.sex==="male"?" 男":" 女")+" 形態"+e.person.rank:""}${ids.has(e.id) ? " · 編集済み" : ""}</small><strong>${h(resolveName(this.project.content.catalog, e))}</strong></span>
      </button>`;
    }).join("") : "<p class=\"st-empty\">一致するものがありません。</p>";
  }

  private renderRecord(): void {
    const node = this.dialog.querySelector("#studio-record");
    if (!node) return;
    const current = this.current;
    const entity = this.project.content.catalog.entities.get(current.artSource);
    node.innerHTML = `<form id="studio-edit-form">
      <div class="st-record-head">
        <div class="st-portrait" id="studio-sprite">${entity ? this.library.spriteHtml(entity.artKey, current.kind, 60) : ""}</div>
        <div class="st-record-title"><small>${KINDS[current.kind]}　${this.numberLabel(current.number)}${current.added ? " · 新規" : ""}</small>
          <h2 id="studio-record-name">${h(String(current.cells.name ?? "名前未設定"))}</h2></div>
        <span id="studio-draft-badge" class="st-draft${this.dirty ? " pending" : ""}">${this.dirty ? "未保存" : this.storageOk ? "保存済み" : "工房に反映済み"}</span>
      </div>
      <div class="st-edit-area">
      <div id="studio-fields">${recordForm(this.project, current.kind, current.cells)}</div>
      <section class="st-appearance" aria-label="見た目">
        <header><h3>詳細絵</h3><small>${current.kind==="player" ? "会話・図鑑" : current.kind==="enemy" ? "魔物の詳細・図鑑" : "道具の詳細・図鑑"}</small></header>
        <div class="st-picture">
          <div id="studio-picture"></div>
          <div><button type="button" data-studio="picture-select">画像を選ぶ</button>
            <input type="file" id="studio-picture-file" accept="image/png,image/jpeg,image/webp" hidden>
            <button type="button" data-studio="picture-reset">標準に戻す</button>
            <small>PNG・JPEG・WebP<br>画像は .fods に保存</small>
          </div>
        </div>
        <header><h3>ドット絵</h3><small>マップ上の姿</small></header>
        <div class="st-art-picks">
          <label>見た目の元にする絵
            <select id="studio-art-source" data-studio-change="art">
              ${optionList(this.entities(current.kind).map((e) => [e.id, `${this.numberLabel(numberOf(e.id))} ${e.name}`]), current.artSource)}
              <option value="blank"${current.artSource === "blank" ? " selected" : ""}>何も描かれていない絵（16×16）</option>
            </select>
          </label>
          <button type="button" data-studio="art" aria-expanded="${current.artOpen}">${current.artOpen ? "ドット絵を閉じる" : "ドット絵を描く"}</button>
        </div>
        <div id="studio-art"${current.artOpen ? "" : " hidden"}></div>
      </section>
      </div>
    </form>`;
    if (current.artOpen) this.renderArt();
    this.drawPortrait();
    this.previewPicture();
  }

  private previewPicture(): void {
    const host = this.dialog.querySelector<HTMLElement>("#studio-picture");
    if (!host) return;
    const {kind,number,picture} = this.current;
    const id=recordId(kind,number);
    const saved = this.project.content.catalog.pack.portraits?.[id];
    const base = saved?.fallback ?? saved?.image;
    const show = picture===undefined ? saved : picture===null ?
      (base ? {image:base} : undefined) : {image:picture, fallback:base};
    host.innerHTML = pictureHtml(show,"未設定");
    const reset=this.dialog.querySelector<HTMLButtonElement>('[data-studio="picture-reset"]');
    if (reset) reset.disabled = picture===null || (picture===undefined && !this.project.content.report.overrides.includes(id+"-portrait"));
  }

  private async readPicture(file: File) {
    const editing=this.current;
    this.importing=true;
    try {
      const picture = await importPicture(file);
      if (editing!==this.current || !this.dialog.open) return;
      this.current.picture=picture;
      this.markDirty();
      this.previewPicture();
      this.announce({text:"詳細絵を読み込みました。保存すると工房の試遊と書き出しに反映されます。"});
    } catch (error) {
      if (editing===this.current) this.announce(this.errorNote(error));
    } finally { this.importing=false; }
  }

  private renderArt(): void {
    const host = this.dialog.querySelector<HTMLElement>("#studio-art");
    if (!host) return;
    const draft = this.current;
    const art = this.project.content.catalog.entities.get(draft.artSource);
    const pixels = art && this.project.content.catalog.pack.art[art.artKey];
    this.recordArt=new StudioArt(host, draft.drawing ?? editableDrawing(pixels, this.project.palette), this.project.palette, (drawing) => {
      draft.drawing = drawing;
      this.markDirty();
      this.drawPortrait();
    });
  }

  private drawPortrait(): void {
    const draft = this.current;
    const drawing = draft.drawing;
    const node = this.dialog.querySelector("#studio-sprite");
    if (!drawing || !node) return;
    // Show the same indexed pixels that will be written, not an approximation of a borrowed drawing.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = drawing.size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawing.frames[0].forEach((row, y) => row.forEach((key, x) => {
      const color = key && this.project.palette.get(key);
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
      }
    }));
    node.replaceChildren(canvas);
  }

  private useFloorScore = true;

  private trialHtml(): string {
    const { trial } = this;
    const selected = (kind: EntityKind) => this.project.content.catalog.entities.get(trial[kind]);
    const { pack } = this.project.content.catalog;
    const options: Array<readonly [string, string]> = [["", "試遊室（選んだ敵と道具を固定配置）"],
      ...pack.scenarios.map((s) => [s.id, `${s.name}（既存の配置）`] as const)];
    return `<form id="studio-trial-form" class="st-trial">
      <div class="st-trial-intro">
        <p class="st-kicker">PLAYTEST / LOCAL ONLY</p><h2>作った中身を遊んで確かめる</h2>
        <p>試遊のセーブや記録は残りません。主人公、敵、道具の組み合わせは変えられます。</p>
      </div>
      <div class="st-trial-choices">
      ${KIND_LIST.map((kind) => {
        const e = selected(kind);
        return `<label class="st-trial-card"${trial.scenario && kind !== "player" ? " hidden" : ""}>
          <span class="st-icon">${e ? this.library.spriteHtml(e.artKey, kind, 52) : ""}</span><b>${KINDS[kind]}</b>
          <select aria-label="試遊する${KINDS[kind]}" data-trial="${kind}">
            ${optionList(this.entities(kind).map((entry) => [entry.id, this.recordLabel(entry)]), trial[kind])}
          </select>
        </label>`;
      }).join("")}
      </div>
      <label class="st-trial-field">ステージ
        <select data-trial="scenario">${optionList(options, trial.scenario)}</select>
      </label>
      <p class="st-help">${trial.scenario
        ? "既存の配置で試遊します。階を指定すると、その階だけを切り出して試せます。"
        : "上に敵1体、左下に道具1つ。いつでも同じ位置から始まります。"}</p>
      ${trial.scenario?`<label class="st-trial-field">試す階（空欄で全階）
        <input data-trial="floor" type="number" inputmode="numeric" placeholder="全階" value="${trial.floor ?? ""}" min="1" max="${this.project.content.catalog.scenarios.get(trial.scenario)?.floors.length ?? 1}">
      </label><label class="st-trial-field">音楽
        <select data-trial="music">${optionList([["floor","階ごとのBGM"],["practice","試遊専用の曲"]],this.useFloorScore?"floor":"practice")}</select>
      </label>`:""}
      <label class="st-trial-field">シード（同じ数字なら同じ試遊）
        <input data-trial="seed" type="number" inputmode="numeric" value="${trial.seed}" min="0" max="${SEED_MAX}" required>
      </label>
      <button type="submit" class="st-primary st-launch">試遊を始める <span aria-hidden="true">▶</span></button>
    </form>`;
  }

  private action(event: MouseEvent): void {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-studio]");
    if (!button || button.disabled || this.importing) return;
    const action = button.dataset.studio;
    if (action==="picture-select") {
      this.dialog.querySelector<HTMLInputElement>("#studio-picture-file")?.click();
      return;
    }
    if (action==="picture-reset") {
      this.current.picture=null;
      this.markDirty();
      this.previewPicture();
      return;
    }
    if (action==="preview-fx") {
      this.previewEffect();
      return;
    }
    if (action==="block") {
      const op=button.dataset.blockAction;
      if (!op) return;
      blockAction(this.current.cells,op,Number(button.dataset.index));
      this.markDirty();
      this.drawFields();
      const target = this.dialog.querySelector<HTMLElement>(op==="meat" ? "#studio-field-sourceNo" : '[data-block-action="add"]');
      target?.focus({preventScroll:true});
      return;
    }
    if (action === "close") this.close();
    else if(action&&Object.hasOwn(PAGES,action)) {
      if (!this.dirty || this.save()) this.changePane(action as Pane);
    } else if (action === "import-trigger") {
      if (!this.extras.flush()) return;
      this.dialog.querySelector<HTMLInputElement>("#studio-import")?.click();
    } else if (action === "export"||action==="bundle") {
      if (this.extras.flush() && (!this.dirty || this.save())) this.download(action==="bundle");
    } else if (action === "kind") {
      const kind = button.dataset.kind as EntityKind;
      if (kind === this.current.kind) return;
      const first = this.entities(kind)[0];
      if (first && this.allowDiscard()) {
        this.select(first.id);
        this.dialog.querySelector<HTMLElement>(`[data-kind="${kind}"]`)?.focus();
      }
    } else if (action === "record") {
      const id = button.dataset.id;
      if (!id || id === recordId(this.current.kind, this.current.number) || !this.allowDiscard()) return;
      this.select(id, false);
      this.dialog.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus();
    } else if (action === "clone") {
      const no = Number(this.dialog.querySelector<HTMLSelectElement>("#studio-copy-to")?.value);
      if (!this.dirty || this.save()) this.clone(no);
    } else if (action === "undo" && (this.padMode||this.allowDiscard())) {
      this.undoRecord();
    } else if (action === "art") {
      const host = this.dialog.querySelector<HTMLElement>("#studio-art");
      if (!host) return;
      const open = this.current.artOpen = !this.current.artOpen;
      host.hidden = !open;
      button.textContent = open ? "ドット絵を閉じる" : "ドット絵を描く";
      button.setAttribute("aria-expanded", String(open));
      if (open) this.renderArt();
    }
  }

  private undoRecord():void{
    const current=this.current;
    const source=current.added&&current.artSource!=="blank"?current.artSource:recordId(current.kind,current.number);
    this.select(current.added&&!this.project.occupied[current.kind].has(current.number)
      ? (this.entities(current.kind).find(e=>e.id===source)?.id??this.entities(current.kind)[0].id):source,false);
    this.announce({text:"未保存の変更を戻しました。"});
    if(this.padMode)padFocus(this.dialog,this.dialog.querySelector('[data-studio="clone"]')??undefined);
  }

  private allowDiscard(): boolean {
    if(this.dirty&&this.padMode){
      this.announce({text:"未保存の変更があります。START で保存、X で取り消せます。"});return false;
    }
    return !this.dirty || window.confirm("このレコードの未保存の変更を取り消しますか？");
  }

  private changePane(pane: Pane): void {
    if (pane === this.pane || !this.extras.flush()) return;
    this.extras.close();
    this.pane = pane;
    this.render();
    this.dialog.querySelector<HTMLElement>(`[data-studio="${pane}"]`)?.focus();
  }

  private select(id: string, resetSearch = true): void {
    if (!this.project.content.catalog.entities.has(id)) {
      id = this.entities(this.current.kind)[0]?.id ?? recordId(this.current.kind, 1);
    }
    this.current = this.editing(id);
    this.trial[this.current.kind] = id;
    this.dirty = false;
    if (resetSearch) this.search = "";
    this.render();
  }

  private clone(no:number): void {
    const source = this.current;
    const destination = copyTargets(this.project,source.kind,source.number).find(e=>numberOf(e.id)===no);
    if (!destination) return;
    const entity = this.project.content.catalog.entities.get(source.artSource);
    const art = entity && this.project.content.catalog.pack.art[entity.artKey];
    this.current = {
      kind: source.kind, number: no, artSource: source.artSource, artOpen: false, added: true,
      picture: this.project.content.catalog.pack.portraits?.[recordId(source.kind,source.number)]?.image,
      cells: { ...source.cells, name: `${String(source.cells.name ?? KINDS[source.kind]).slice(0, 53)}（コピー）` },
      drawing: source.drawing ? structuredClone(source.drawing) : art ? editableDrawing(art, this.project.palette) : undefined,
    };
    this.dirty = true;
    this.render();
    this.announce({ text: `${this.recordLabel(destination)} の上書き案です。保存すると、この番号を使う場面にも反映されます。` });
    this.dialog.querySelector<HTMLInputElement>("#studio-field-name")?.select();
  }

  private markDirty(): void {
    this.dirty = true;
    const badge = this.dialog.querySelector("#studio-draft-badge");
    const trial = this.dialog.querySelector<HTMLButtonElement>("[data-studio=trial]");
    if (trial) trial.innerHTML = "<b>05</b> 保存して試遊";
    if (badge) {
      badge.textContent = "未保存";
      badge.classList.add("pending");
    }
    this.dialog.querySelector<HTMLButtonElement>("[data-studio=undo]")?.removeAttribute("disabled");
  }

  private input(event: Event): void {
    const control = event.target;
    if (control instanceof HTMLInputElement && control.id === "studio-search") {
      this.search = control.value;
      this.renderList();
      return;
    }
    if (!(control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement)) return;
    if (control.dataset.blockField && control instanceof HTMLInputElement) {
      if (control.checkValidity()) blockChange(this.current.cells,Number(control.dataset.index),control.dataset.blockField,control.value);
      this.markDirty();
      return;
    }
    if (control instanceof HTMLInputElement && control.dataset.trial === "floor") {
      this.trial.floor = control.value ? control.valueAsNumber : undefined;
      return;
    }
    if (control instanceof HTMLInputElement && control.dataset.trial === "seed") {
      this.trial.seed = control.valueAsNumber;
      return;
    }
    if (!control.closest("#studio-edit-form") || !control.name) return;
    this.current.cells[control.name] = fieldValue(control);
    this.markDirty();
    if (control.name === "name") {
      const heading = this.dialog.querySelector("#studio-record-name");
      if (heading) heading.textContent = control.value || "名前未設定";
    }
  }

  private drawFields() {
    const host=this.dialog.querySelector<HTMLElement>("#studio-fields");
    if (!host) return;
    const keep = host.querySelector(".st-details")?.hasAttribute("open");
    host.innerHTML = recordForm(this.project,this.current.kind,this.current.cells);
    if (keep) host.querySelector(".st-details")?.setAttribute("open","");
  }

  private change(event: Event): void {
    const control = event.target;
    if (control instanceof HTMLInputElement && control.id==="studio-picture-file") {
      const file=control.files?.[0];
      if (file && !this.importing) void this.readPicture(file);
      control.value="";
      return;
    }
    if (control instanceof HTMLInputElement && control.id === "studio-import") {
      const file = control.files?.[0];
      if (file) void this.importFile(file);
      control.value = "";
      return;
    }
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) return;
    if (control.dataset.blockField) {
      if (control instanceof HTMLInputElement) {
        const label=this.dialog.querySelector(`[data-description="${control.dataset.index}"]`);
        const itemCode = this.current.cells.program;
        if (label && itemCode) label.textContent=describeClause(readProgram(String(itemCode))[Number(control.dataset.index)]);
        const code=this.dialog.querySelector(".st-program-code code");
        if (code) code.textContent=String(this.current.cells.program ?? "");
        return;
      }
      blockChange(this.current.cells,Number(control.dataset.index),control.dataset.blockField,control.value);
      this.markDirty();
      this.drawFields();
      if (control instanceof HTMLSelectElement) this.dialog.querySelector<HTMLElement>("#"+control.id)?.focus({preventScroll:true});
      return;
    }
    if (control instanceof HTMLSelectElement && control.dataset.trial) {
      const value = control.value;
      const prop = control.dataset.trial;
      if (prop === "scenario") {
        this.trial.scenario = value || undefined;
        this.trial.floor = undefined;
      } else if (prop === "music") {
        this.useFloorScore = value === "floor";
        return;
      }
      else if (prop === "player" || prop === "enemy" || prop === "item") this.trial[prop] = value;
      this.render();
      this.dialog.querySelector<HTMLElement>(`[data-trial="${prop}"]`)?.focus();
      return;
    }
    if (control.dataset.studioChange === "art") {
      const entity = this.project.content.catalog.entities.get(control.value);
      this.current.artSource = entity?.id ?? "blank";
      this.current.drawing = editableDrawing(entity && this.project.content.catalog.pack.art[entity.artKey], this.project.palette);
      this.markDirty();
      if (this.current.artOpen) this.renderArt();
      this.drawPortrait();
      return;
    }
    if (!control.closest("#studio-edit-form") || !control.name) return;
    const refresh = updateField(this.current.cells, control.name, fieldValue(control));
    this.markDirty();
    if (control.name==="visual") this.previewEffect();
    if (["pattern","seal","imprint","element"].includes(control.name)) {
      const preview = this.dialog.querySelector<HTMLElement>(".st-technique");
      if (preview) preview.innerHTML = techniquePreview(this.current.cells);
    }
    if (refresh) {
      const host = this.dialog.querySelector<HTMLElement>("#studio-fields");
      const details = host?.querySelector("details")?.open;
      if (host) {
        host.innerHTML = recordForm(this.project, this.current.kind, this.current.cells);
        if (details) host.querySelector("details")?.setAttribute("open", "");
        if (control instanceof HTMLSelectElement) this.dialog.querySelector<HTMLElement>(`#${control.id}`)?.focus();
      }
    }
  }

  private previewEffect() {
    const cells=this.current.cells;
    const visual=cells.visual ?? (cells.category==="scroll"?"nova":undefined);
    const button=this.dialog.querySelector<HTMLButtonElement>(".st-spell");
    if(!button)return;
    button.disabled=!visual;
    const canvas=button.querySelector("canvas");
    previewSpell(canvas,visual);
  }

  private save(): boolean {
    const form = this.dialog.querySelector<HTMLFormElement>("#studio-edit-form");
    if (this.importing || !form?.reportValidity()) return false;
    if (!this.dirty) return true;
    try {
      const next = commitRecord(this.project, this.current);
      this.persist(next);
      const { kind, number, artOpen } = this.current;
      const id = recordId(kind, number);
      this.trial[kind] = id;
      this.current = this.editing(id);
      this.current.artOpen = artOpen;
      this.dirty = false;
      this.search = "";
      this.render();
      this.announce({ text: this.storageOk ? `${this.numberLabel(number)} を保存しました。試遊で確認できます。` :
        this.storageNotice() });
      this.dialog.querySelector<HTMLElement>('[form="studio-edit-form"]')?.focus();
      return true;
    } catch (error) {
      this.announce(this.errorNote(error));
      return false;
    }
  }

  private persist(project: Project): void {
    try {
      // A second tab shouldn't silently overwrite a project validated against older cells.
      if (localStorage.getItem(DRAFT_KEY) !== this.stored) {
        this.storageConflict = true;
        this.storageOk = false;
      } else {
        const bundle=this.pack(project);
        localStorage.setItem(DRAFT_KEY,bundle);
        this.stored=bundle;
        this.storageOk = true;
        this.storageConflict = false;
      }
    } catch {
      this.storageOk = false;
    }
    this.project = project;
    this.library = new ArtLibrary(project.content.catalog.pack);
  }

  private storageNotice(): string {
    return this.storageConflict
      ? "別のタブの保存は上書きしていません。この変更を残すには .fods を書き出してください。"
      : "このブラウザには保存できないので .fods を書き出してください。";
  }

  private pack(project=this.project):string{
    return JSON.stringify({format:"open-rogue-studio",version:1,workbook:project.text,score:this.score});
  }

  private async importFile(file: File): Promise<void> {
    if (this.importing) return;
    this.importing = true;
    try {
      const json=file.name.toLowerCase().endsWith(".json");
      if ((!json&&!file.name.toLowerCase().endsWith(".fods")) || file.size > (json?MAX_BUNDLE:STUDIO_FILE_BYTES)) {
        throw new StudioIssue("上書き用 .fods（全体3MB、書式を除いて2MBまで）か、工房の作品 .json を選んでください。");
      }
      const imported=unpack(await file.text());
      const next = startProject(this.project.sources, imported.workbook);
      if ((this.dirty || this.project.content.report.overrides.length > 0) &&
        !window.confirm("今の工房をこのファイルで置き換えますか？ 保存済みの工房を残すならキャンセルして書き出してください。")) return;
      this.score=imported.score;
      this.extras.reset();
      this.persist(next);
      for (const kind of KIND_LIST) {
        if (!this.entities(kind).some((e) => e.id === this.trial[kind])) this.trial[kind] = this.entities(kind)[0]?.id ?? recordId(kind, 1);
      }
      this.pane = "records";
      this.select(this.trial[this.current.kind]);
      this.announce({ text: `${file.name} を読み込みました（有効な上書き ${next.content.report.overrides.length}件）。${this.storageOk ? "" : this.storageNotice()}` });
    } catch (error) {
      this.announce(this.errorNote(error));
    } finally {
      this.importing = false;
    }
  }

  private download(bundle=false): void {
    const url = URL.createObjectURL(new Blob([bundle?this.pack():exportProject(this.project)], { type:bundle?"application/json":"application/vnd.oasis.opendocument.spreadsheet-flat-xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = bundle?"open-rogue-studio.json":"open-rogue-override.fods";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.announce({ text: bundle?"BGMも入った作品ファイルを書き出しました。":"上書き用 .fods を書き出しました。番号付きの曲も含みます。試遊専用の曲は「作品 保存」で残せます。" });
  }

  private submit(event: SubmitEvent): void {
    if (!(event.target instanceof HTMLFormElement)) return;
    event.preventDefault();
    if (this.importing) return;
    if (event.target.id === "studio-edit-form") this.save();
    if (event.target.id === "studio-trial-form") this.launchTrial(this.trial);
  }

  private launchTrial(request:Trial):void{
    try{
      const trial={...request,score:request.scenario && this.useFloorScore ? undefined : this.score};
      const content=trialContent(this.project,trial);
      this.extras.close();
      this.dialog.close();
      this.launch(content,trial);
    }catch(error){this.announce(this.errorNote(error));}
  }
}
