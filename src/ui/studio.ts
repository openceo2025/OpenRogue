import type { LoadedGameContent } from "../core/content";
import { commitRecord, editableDrawing, entityCells, exportProject, nextFree, numberOf, startProject, STUDIO_MAX_BYTES, StudioIssue, trialContent, type Project, type RecordEdit, type StudioSources, type Trial } from "../core/studio";
import type { EntityDefinition, EntityKind } from "../core/types";
import type { Drawing } from "../core/workbook/edit";
import { recordId } from "../core/workbook/records";
import { ArtLibrary } from "./art";
import { escapeHtml as h } from "./hud";
import { StudioArt } from "./studioArt";
import { fieldValue, KINDS, optionList, recordForm, updateField } from "./studioFields";
import "./studio.css";

const DRAFT_KEY = "open-rogue.studio.workbook.v1";
const KIND_LIST = Object.keys(KINDS) as EntityKind[];
const SEED_MAX = 4294967295;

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
  private pane: "records" | "trial" = "records";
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
    try { this.stored = localStorage.getItem(DRAFT_KEY); }
    catch { this.storageOk = false; }
    try {
      this.project = startProject(sources, this.stored ?? undefined);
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
    this.dialog.id = "creator-studio";
    this.dialog.setAttribute("aria-labelledby", "creator-title");
    this.dialog.lang = "ja";
    document.body.append(this.dialog);
    this.dialog.addEventListener("click", (event) => this.action(event));
    this.dialog.addEventListener("input", (event) => this.input(event));
    this.dialog.addEventListener("change", (event) => this.change(event));
    this.dialog.addEventListener("submit", (event) => this.submit(event));
    this.dialog.addEventListener("cancel", (event) => { event.preventDefault(); this.close(); });
    window.addEventListener("beforeunload", (event) => {
      if (!this.dirty && this.storageOk) return;
      if (!this.dirty && !this.project.content.report.overrides.length) return;
      event.preventDefault();
      event.returnValue = true;
    });
  }

  get isOpen(): boolean { return this.dialog.open; }

  open(): void {
    if (this.dialog.open) return;
    this.render();
    this.dialog.showModal();
    this.dialog.querySelector<HTMLElement>("#creator-title")?.focus();
  }

  private close(): void {
    // Closing doesn't discard in-memory edits; reopen this same editor without disturbing the normal game.
    if (this.importing) return;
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
          <button type="button" data-studio="close">タイトルへ</button>
          <input type="file" id="studio-import" accept=".fods,application/vnd.oasis.opendocument.spreadsheet-flat-xml" hidden>
        </div>
      </header>
      <div class="st-toolbar">
        <div class="st-step" aria-label="工房の画面">
          <button type="button" data-studio="records" aria-pressed="${pane === "records"}"><b>01</b> 編集</button>
          <button type="button" data-studio="trial" aria-pressed="${pane === "trial"}"><b>02</b> ${this.dirty ? "保存して試遊" : "試遊"}</button>
        </div>
        <span class="st-local">${this.storageOk ? "この端末に保存" : "端末保存なし · 書き出して保管"}</span>
      </div>
      <div class="st-notice" role="status" aria-live="polite"></div>
      <div class="st-scroll">
        ${pane === "records" ? this.recordsHtml() : this.trialHtml()}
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
    }
  }

  private recordsHtml(): string {
    return `<div class="st-workspace">
      <aside class="st-library" aria-label="レコード一覧">
        <div class="st-kinds" aria-label="レコードの種類">
          ${KIND_LIST.map((kind) => `<button type="button" data-studio="kind" data-kind="${kind}"
            aria-pressed="${kind === this.current.kind}">${KINDS[kind]}</button>`).join("")}
        </div>
        <label class="st-search"><span>名前・番号から探す</span><input aria-label="名前・番号から探す" id="studio-search" type="search" value="${h(this.search)}" autocomplete="off" placeholder="例：スライム"></label>
        <div class="st-list" id="studio-list"></div>
        <button type="button" class="st-copy" data-studio="clone"${nextFree(this.project, this.current.kind) === undefined ? " disabled" : ""}>
          ＋ 選んだ${KINDS[this.current.kind]}を複製して追加
        </button>
      </aside>
      <div class="st-record" id="studio-record"></div>
    </div>`;
  }

  private renderList(): void {
    const slot = this.dialog.querySelector("#studio-list");
    if (!slot) return;
    const current = this.current;
    const filter = this.search.trim().toLocaleLowerCase("ja");
    const ids = new Set(this.project.content.report.overrides);
    const list = this.entities(current.kind).filter((entity) => {
      const n = numberOf(entity.id);
      return !filter || `${this.numberLabel(n)} ${n} ${entity.name.toLocaleLowerCase("ja")}`.includes(filter);
    });
    slot.innerHTML = list.length ? list.map((e) => {
      const n = numberOf(e.id);
      const active = !current.added && current.number === n;
      return `<button type="button" data-studio="record" data-id="${e.id}" aria-pressed="${active}" class="st-row">
        <span class="st-icon">${this.library.spriteHtml(e.artKey, e.kind, 36)}</span>
        <span class="st-row-text"><small>${this.numberLabel(n)}${ids.has(e.id) ? " · 編集済み" : ""}</small><strong>${h(e.name)}</strong></span>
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
        <header><h3>見た目</h3><small>色やコマはワークブックと共通</small></header>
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
  }

  private renderArt(): void {
    const host = this.dialog.querySelector<HTMLElement>("#studio-art");
    if (!host) return;
    const draft = this.current;
    const art = this.project.content.catalog.entities.get(draft.artSource);
    const pixels = art && this.project.content.catalog.pack.art[art.artKey];
    new StudioArt(host, draft.drawing ?? editableDrawing(pixels, this.project.palette), this.project.palette, (drawing) => {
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

  private trialHtml(): string {
    const { trial } = this;
    const selected = (kind: EntityKind) => this.project.content.catalog.entities.get(trial[kind]);
    const { pack } = this.project.content.catalog;
    const options: Array<readonly [string, string]> = [["", "試遊室（選んだ敵と道具を固定配置）"],
      ...pack.scenarios.filter((s) => s.listed || s.id === pack.entryScenarioId).map((s) => [s.id, `${s.name}（既存の配置）`] as const)];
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
            ${optionList(this.entities(kind).map((entry) => [entry.id, `${this.numberLabel(numberOf(entry.id))} ${entry.name}`]), trial[kind])}
          </select>
        </label>`;
      }).join("")}
      </div>
      <label class="st-trial-field">ステージ
        <select data-trial="scenario">${optionList(options, trial.scenario)}</select>
      </label>
      <p class="st-help">${trial.scenario
        ? "既存の配置で試遊します。追加した敵・道具を選んで出すには試遊室を使ってください。"
        : "上に敵1体、左下に道具1つ。いつでも同じ位置から始まります。"}</p>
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
    if (action === "close") this.close();
    else if (action === "records") this.changePane("records");
    else if (action === "trial") {
      if (!this.dirty || this.save()) this.changePane("trial");
    } else if (action === "import-trigger") {
      this.dialog.querySelector<HTMLInputElement>("#studio-import")?.click();
    } else if (action === "export") {
      if (!this.dirty || this.save()) this.download();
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
    } else if (action === "clone" && (!this.dirty || this.save())) {
      this.clone();
    } else if (action === "undo" && this.allowDiscard()) {
      this.select(this.current.added ? this.current.artSource : recordId(this.current.kind, this.current.number), false);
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

  private allowDiscard(): boolean {
    return !this.dirty || window.confirm("このレコードの未保存の変更を取り消しますか？");
  }

  private changePane(pane: "records" | "trial"): void {
    if (pane === this.pane) return;
    this.pane = pane;
    this.render();
    this.dialog.querySelector<HTMLElement>(`[data-studio="${pane}"]`)?.focus();
  }

  private select(id: string, resetSearch = true): void {
    if (!this.project.content.catalog.entities.has(id)) {
      id = this.entities(this.current.kind)[0]?.id ?? recordId(this.current.kind, 1);
    }
    this.current = this.editing(id);
    this.dirty = false;
    if (resetSearch) this.search = "";
    this.render();
  }

  private clone(): void {
    const source = this.current;
    const no = nextFree(this.project, source.kind);
    if (no === undefined) return;
    const entity = this.project.content.catalog.entities.get(source.artSource);
    const art = entity && this.project.content.catalog.pack.art[entity.artKey];
    this.current = {
      kind: source.kind, number: no, artSource: source.artSource, artOpen: false, added: true,
      cells: { ...source.cells, name: `${String(source.cells.name ?? KINDS[source.kind]).slice(0, 53)}（コピー）` },
      drawing: source.drawing ? structuredClone(source.drawing) : art ? editableDrawing(art, this.project.palette) : undefined,
    };
    this.dirty = true;
    this.render();
    this.announce({ text: `${this.numberLabel(no)} に複製しました。名前や能力を変えて保存できます。` });
    this.dialog.querySelector<HTMLInputElement>("#studio-field-name")?.select();
  }

  private markDirty(): void {
    this.dirty = true;
    const badge = this.dialog.querySelector("#studio-draft-badge");
    const trial = this.dialog.querySelector<HTMLButtonElement>("[data-studio=trial]");
    if (trial) trial.innerHTML = "<b>02</b> 保存して試遊";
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

  private change(event: Event): void {
    const control = event.target;
    if (control instanceof HTMLInputElement && control.id === "studio-import") {
      const file = control.files?.[0];
      if (file) void this.importFile(file);
      control.value = "";
      return;
    }
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) return;
    if (control instanceof HTMLSelectElement && control.dataset.trial) {
      const value = control.value;
      const prop = control.dataset.trial;
      if (prop === "scenario") this.trial.scenario = value || undefined;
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

  private save(): boolean {
    const form = this.dialog.querySelector<HTMLFormElement>("#studio-edit-form");
    if (!form?.reportValidity()) return false;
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
        localStorage.setItem(DRAFT_KEY, project.text);
        this.stored = project.text;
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

  private async importFile(file: File): Promise<void> {
    if (this.importing) return;
    this.importing = true;
    try {
      if (!file.name.toLowerCase().endsWith(".fods") || file.size > STUDIO_MAX_BYTES) {
        throw new StudioIssue("2MB以下の上書き用 .fods を選んでください。");
      }
      const next = startProject(this.project.sources, await file.text());
      if ((this.dirty || this.project.content.report.overrides.length > 0) &&
        !window.confirm("今の工房をこのファイルで置き換えますか？ 保存済みの工房を残すならキャンセルして書き出してください。")) return;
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

  private download(): void {
    const url = URL.createObjectURL(new Blob([exportProject(this.project)], { type: "application/vnd.oasis.opendocument.spreadsheet-flat-xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "open-rogue-override.fods";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.announce({ text: "上書き用 .fods を書き出しました。工房や LibreOffice で開けます。" });
  }

  private submit(event: SubmitEvent): void {
    if (!(event.target instanceof HTMLFormElement)) return;
    event.preventDefault();
    if (this.importing) return;
    if (event.target.id === "studio-edit-form") this.save();
    if (event.target.id === "studio-trial-form") {
      try {
        const trial = { ...this.trial };
        const content = trialContent(this.project, trial);
        this.dialog.close();
        this.launch(content, trial);
      } catch (error) {
        this.announce(this.errorNote(error));
      }
    }
  }
}
