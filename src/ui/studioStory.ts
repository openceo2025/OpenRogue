import { dialogueText, GIFTS, MAX_ANSWERS, MAX_LINES, MAX_SCRIPT, readDialogue, speakers, type Dialogue, type Gift } from "../core/dialogue";
import { commitDialogue, commitEncounters, numberOf, StudioIssue, type Project, type Trial } from "../core/studio";
import { featureText, isHazard, isPortal, linkOf, travelTo, type Feature } from "../core/terrain";
import { dialogueSource } from "../core/workbook/edit";
import { recordId } from "../core/workbook/records";
import { escapeHtml as h } from "./hud";
import { optionList } from "./studioFields";
import { ArtLibrary } from "./art";
import type { MapDefinition, ScenarioDefinition } from "../core/types";

export type StoryHooks = {
  project: () => Project;
  trial: () => Trial;
  commit: (project:Project) => void;
  notice: (text:string, bad?:boolean) => void;
  audition: (trial: Trial) => void;
};
const num = (value: number, name: string, max: number, min = 1) =>
  `<input type="number" inputmode="numeric" min="${min}" max="${max}" value="${value}" data-scene="${name}" required>`;
const caption = (name: string, inner: string) => `<label class="st-field"><span>${name}</span>${inner}</label>`;
const button = (name: string, label: string, more = "") =>
  `<button type="button" data-story="${name}" ${more}>${label}</button>`;
const compact = (text: string) => text.length > 19 ? text.slice(0,18)+"…" : text;
const locked = (yes: boolean) => yes ? "disabled" : "";

/** Only the conversation and additional feature cells on one floor are edited here.
 * The normal game does not read a project and no gameplay is simulated in the editor. */
export class StoryDesk {
  private scenario = "scenario-004";
  private floor = 1;
  private speaker = 0;
  private mode: "talk" | "script" | "route" = "talk";
  private lines: Dialogue = [];
  private line = 1;
  private source = "";
  private marks: Feature[] = [];
  private pin = 0;
  private loaded?: Project;
  private host?: HTMLElement;
  private undo?: Dialogue;
  dirty = false;

  constructor(private hooks: StoryHooks) {}
  private get catalog(){return this.hooks.project().content.catalog;}
  private get adventure(){return this.catalog.scenarios.get(this.scenario)!;}
  private get area(){return this.adventure.floors[this.floor-1];}
  private get person(){return this.catalog.entities.get(recordId("player",this.speaker));}
  private get current(){return this.lines.find(n=>n.id===this.line)!;}
  private get map(){return this.catalog.maps.get(this.area.mapId)!;}
  reset(){this.loaded=undefined; this.dirty=false;}

  private load() {
    this.loaded=this.hooks.project();
    if (!this.catalog.scenarios.has(this.scenario)) this.scenario=this.catalog.pack.entryScenarioId;
    if (!this.area) this.floor=1;
    const actors=speakers(this.area);
    if (!actors.includes(this.speaker)) this.speaker=actors[0] ?? 0;
    this.marks=structuredClone(this.area.features ?? []);
    this.pin=0;
    this.line=1;
    this.lines=structuredClone(this.area.dialogues?.[this.speaker] ??
      [{id:1,text:this.person?.person?.speech ?? "よい旅を。",answers:[]}]);
    this.source=dialogueSource(this.loaded.book,numberOf(this.scenario),this.floor,this.speaker) ?? dialogueText(this.lines);
    this.undo=undefined;
    this.dirty=false;
  }

  show(host:HTMLElement) {
    this.host=host;
    if (this.loaded!==this.hooks.project()) this.load();
    this.render();
  }
  private render(focus?: string) {
    const host=this.host!;
    const name=(s:ScenarioDefinition)=>"#"+numberOf(s.id)+" "+s.name;
    const floorName=(i:number)=> (i+1)+"階　"+(this.adventure.floors[i].zone ?? this.catalog.maps.get(this.adventure.floors[i].mapId)?.name ?? "");
    const fields = caption("シナリオ",`<select data-scene="scenario">${optionList(this.catalog.pack.scenarios.map(s=>[s.id,name(s)]),this.scenario)}</select>`)
      + caption("フロア",`<select data-scene="floor">${optionList(this.adventure.floors.map((_,i)=>[i+1,floorName(i)]),this.floor)}</select>`);
    const cast=speakers(this.area);
    const canEdit=this.mode==="route" || !!cast.length;
    host.innerHTML=`<div class="st-scene">
      <div class="st-feature-title"><small>物語の工房</small><h2>会話と行き先</h2></div>
      <div class="sd-field-row">${fields}
        ${this.mode==="route" ? "" : caption("話し相手",`<select data-scene="speaker" ${locked(!cast.length)}>${cast.length ?
        optionList(cast.map(no=>[no,"#"+no+" "+this.catalog.entities.get(recordId("player",no))!.name]),this.speaker):"<option>この階にはいません</option>"}</select>`)}
      </div>
      <div class="sd-toolbar">
        <div role="group" aria-label="編集方法">${(["talk","script","route"] as const).map((mode,i)=>
          button(mode,["会話の分岐","テキスト","地形の配置"][i],`aria-pressed="${this.mode===mode}"`)).join("")}</div>
        <div>${button("reset","元に戻す")}${button("save","保存",`class="st-primary" ${locked(!canEdit)}`)}
          ${button("play","保存して試遊",locked(!canEdit))}</div>
      </div>
      ${!canEdit ? `<p class="sd-card">この階に話し相手はいません。人物のいる階を選ぶか、上書きブックの floors シートで npc 〜 npc4 に人物番号を指定できます。</p>` :
        this.mode==="route"?this.layout():this.mode==="script"?this.raw():this.talk()}
      <div class="sd-foot" role="status"></div>
    </div>`;
    host.onclick=e=>{
      const target=(e.target as HTMLElement).closest<HTMLButtonElement>("button[data-story]");
      if (target && !target.disabled) this.attempt(()=>this.action(target.dataset.story!));
    };
    host.oninput=e=>{
      const el=e.target;
      if(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
        this.attempt(()=>this.input(el));
    };
    host.onchange=e=>{
      const el=e.target;
      if(el instanceof HTMLSelectElement) this.attempt(()=>this.select(el));
    };
    if(this.mode==="route") this.draw();
    this.status();
    if (focus) host.querySelector<HTMLElement>(focus)?.focus();
    const nav=host.querySelector(".sd-index nav");
    const selected=nav?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (nav && selected && nav.scrollWidth>nav.clientWidth)
      nav.scrollLeft=selected.getBoundingClientRect().left-nav.getBoundingClientRect().left-(nav.clientWidth-selected.clientWidth)/2;
  }

  private talk():string {
    const node=this.current;
    const face=new ArtLibrary(this.catalog.pack).spriteHtml(this.person!.artKey,"player",48);
    const steps=this.lines.map(l=>button("line:"+l.id,`<b>${l.id}</b><span>${h(compact(l.text) || "未入力")}</span>`,`aria-pressed="${this.line===l.id}"`)).join("");
    return `<div class="sd-columns">
      <section class="sd-card sd-index">
        <h3>セリフ一覧 <small>${this.lines.length} / ${MAX_LINES}</small></h3>
        <nav aria-label="セリフ一覧">${steps}</nav>
      </section>
      <section class="sd-card sd-speech">
        <div class="sd-actor">${face}<div><small>セリフ ${node.id}</small><h3>${h(this.person!.name)}</h3></div></div>
        ${caption("相手のセリフ", `<textarea data-scene="text" maxlength="200" rows="3">${h(node.text)}</textarea>`)}
        <h3>主人公の返答 <small>${node.answers.length} / ${MAX_ANSWERS}</small></h3>
        ${node.answers.map((answer,i)=>{
          const kind=answer.gift?.kind;
          const next=this.lines.filter(l=>l.id>node.id);
          const gift=kind==="item"?caption("渡す道具",`<select data-scene="item:${i}">${optionList(this.catalog.pack.entities.filter(e=>e.item).map(e=>[numberOf(e.id),"#"+numberOf(e.id)+" "+e.name]),answer.gift?.amount)}</select>`)
            :kind?caption(kind==="gold"?"金貨の枚数":"回復量",num(answer.gift!.amount,"amount:"+i,kind==="feed"?255:9999)):"";
          return `<div class="sd-answer">
            <div class="sd-answer-row">${caption("返答 "+(i+1),`<input type="text" data-scene="label:${i}" maxlength="40" value="${h(answer.label)}">`)}
            ${button("remove:"+i,"削除",`aria-label="返答${i+1}を削除"`)}</div>
            <div class="sd-answer-row">${caption("次のセリフ",`<select data-scene="next:${i}">${optionList(next.map(l=>[l.id,l.id+"　"+compact(l.text)]),answer.next)}</select>`)}
            ${button("line:"+answer.next,"続きへ")}</div>
            <div class="sd-gift">${caption("返答を選んだ時の効果",`<select data-scene="gift:${i}">${optionList([["","なし"],...Object.entries(GIFTS)],kind)}</select>`)}
              ${gift}</div></div>`;
        }).join("")||'<p class="st-help">ここで会話が終わります。返答を追加すると、続きのセリフも作られます。</p>'}
        <div class="sd-tools">${button("add","＋ 返答を追加",locked(node.answers.length>=MAX_ANSWERS || this.lines.at(-1)!.id>=MAX_LINES))}
        ${this.undo?button("undo","直前の分岐を戻す"):""}${this.line!==1?button("home","最初に戻る"):""}</div>
      </section>
    </div>`;
  }

  private raw():string {
    return `<section class="sd-card">
      <h3>上書きブックの会話</h3>
      <p class="st-help">「番号 セリフ」の下に「&gt; 返答 | 次の番号 | 効果」を置きます。効果は省略できます。次の番号には、今より大きい番号を指定します。</p>
      <textarea spellcheck="false" aria-label="会話テキスト" data-scene="script" rows="12" maxlength="${MAX_SCRIPT}">${h(this.source)}</textarea>
      <p class="st-help">item 16 でパンを渡す ／ gold 50 で金貨50枚 ／ heal 10 で体力回復 ／ feed 30 で満腹度回復</p>
      <p class="st-help">この欄は dialogues シートの script セルにそのまま貼れます。# で始まる行はメモです。「-」だけにすると人物の通常のセリフに戻ります。</p>
      ${button("check","分岐を確認")}
    </section>`;
  }

  private layout():string {
    const {map,adventure}=this;
    const types=this.catalog.pack.tiles.filter(t=>isPortal(t.terrain) || isHazard(t.terrain) ||
      t.terrain==="water" || t.terrain==="abyss" || t.id===adventure.goalTileId || this.marks.some(f=>f.tileId===t.id));
    const library=new ArtLibrary(this.catalog.pack);
    const choices=types.map(t=>{
      const link=linkOf(t,adventure.goalTileId);
      const target=link&&travelTo(link.to,this.floor,adventure.floors.length);
      const to = !link ? "" : target===0 ? " → 出口" : target ? " → "+target+"階" : " (行き先なし)";
      return [t.id,"#"+numberOf(t.id)+" "+t.name+to] as const;
    });
    const picture=map.kind==="fixed"?`<div><canvas id="sd-grid" role="img" aria-label="固定マップの配置図"></canvas>
      <p class="st-help">選択中の番号を置きたい場所をタップ。水色は開始地点、金色は通り道の出口です。座標は左上が 0, 0 です。</p></div>`:
      '<p class="st-help">自動生成の部屋に配置します。開始地点・本来の階段・店を避け、空きが足りないときは置ける分だけ配置します。</p>';
    return `<div class="sd-columns sd-layout"><section class="sd-card"><h3>${h(map.name)} <small>${map.width} × ${map.height}</small></h3>${picture}</section>
      <section class="sd-card">
        <h3>この階に追加する地形 <small>${this.marks.length} / 16</small></h3>
        <p class="st-help">本来の地形を残し、この階だけに重ねます。行き先や通行条件は「タイル」で変更できます。</p>
        ${this.marks.map((mark,i)=>{
          const tile=this.catalog.tiles.get(mark.tileId)!;
          return `<div class="sd-mark ${i===this.pin?"selected":""}">
            ${button("pin:"+i, (i+1)+" "+library.spriteHtml(tile.artKey,"tile",24), `aria-label="地形${i+1}を選択" aria-pressed="${i===this.pin}"`)}
            <select aria-label="地形${i+1}" data-scene="tile:${i}">${optionList(choices,mark.tileId)}</select>
            ${button("del:"+i,"削除")}
            ${mark.at?`<div class="sd-xy">${caption("横 X",num(mark.at.x,"x:"+i,map.width-1,0))}${caption("縦 Y",num(mark.at.y,"y:"+i,map.height-1,0))}</div>`:""}
          </div>`;
        }).join("")}
        ${button("place","＋ 地形を追加",locked(this.marks.length>=16 || !types.length))}
        <p class="st-help">floors シートの features 列</p>
        <code id="sd-features">${h(featureText(this.marks) || "追加なし")}</code>
      </section></div>`;
  }

  private draw() {
    const map=this.map;
    const canvas=this.host!.querySelector<HTMLCanvasElement>("#sd-grid");
    const text=this.host!.querySelector("#sd-features");
    if(text) text.textContent=featureText(this.marks)||"追加なし";
    if(!canvas || map.kind!=="fixed") return;
    const size=Math.max(4,Math.min(38,Math.floor(960/Math.max(map.width,map.height))));
    canvas.width=map.width*size;
    canvas.height=map.height*size;
    const ctx=canvas.getContext("2d")!;
    ctx.fillStyle="#0a1623";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    map.cells.forEach((row,y)=>row.forEach((id,x)=>{
      const tile=this.catalog.tiles.get(id);
      if(tile?.blocks) return;
      ctx.fillStyle=linkOf(tile,this.adventure.goalTileId)?"#efc77b":"#39536a";
      ctx.fillRect(x*size,y*size,size-1,size-1);
    }));
    const start=map.playerStart;
    ctx.fillStyle="#80ded2";
    ctx.fillRect(start.x*size,start.y*size,size-1,size-1);
    for(const p of map.placements) {
      ctx.fillStyle="#73879b";
      ctx.fillRect((p.x+.25)*size,(p.y+.25)*size,size/2,size/2);
    }
    this.marks.forEach(({at},i)=>{
      if(!at)return;
      ctx.fillStyle=this.pin===i?"#ffcf82":"#aebaff";
      ctx.fillRect(at.x*size,at.y*size,size-1,size-1);
      ctx.fillStyle="#0e192e";
      ctx.textAlign="center";
      ctx.font="bold "+Math.floor(size*.65)+"px system-ui";
      ctx.fillText(String(i+1),(at.x+.5)*size,(at.y+.73)*size);
    });
    canvas.onclick=e=>this.attempt(()=>{
      const r=canvas.getBoundingClientRect();
      const x=Math.floor(map.width*(e.clientX-r.left)/r.width),y=Math.floor(map.height*(e.clientY-r.top)/r.height);
      if(!this.marks[this.pin]) throw new Error("「地形を追加」を押してから、位置を選んでください。");
      if(!this.available(map,x,y,this.pin)) throw new Error("開始地点や固定の品、ほかの配置と重ならない場所を選んでください。");
      this.marks[this.pin].at={x,y};
      this.dirty=true;
      this.render();
    });
  }
  private available(map: Extract<MapDefinition,{kind:"fixed"}>, x:number, y:number, except=-1) {
    const same=(p:{x:number;y:number})=>p.x===x && p.y===y;
    return !!map.cells[y]?.[x] && !same(map.playerStart) && !map.placements.some(same) &&
      !this.marks.some((m,i)=>i!==except && m.at && same(m.at));
  }
  private newMark(){
    const {map}=this;
    const types=this.catalog.pack.tiles.filter(t=>isPortal(t.terrain));
    const tile = types.find(t=>t.id!==this.adventure.goalTileId && t.terrain==="stairs" &&
      travelTo(t.toFloor ?? "+1",this.floor,this.adventure.floors.length)!==undefined);
    const mark:Feature={tileId:tile?.id ?? this.adventure.goalTileId};
    if(map.kind==="fixed"){
      for(let y=0;y<map.height && !mark.at;y++)for(let x=0;x<map.width;x++){
        const original=this.catalog.tiles.get(map.cells[y][x]);
        if(original && !original.blocks && !linkOf(original,this.adventure.goalTileId) && this.available(map,x,y)){
          mark.at={x,y}; break;
        }
      }
      if(!mark.at)throw new Error("配置できる空きマスがありません。");
    }
    this.pin=this.marks.push(mark)-1;
    this.dirty=true;
    this.render('select[data-scene="tile:'+this.pin+'"]');
  }

  private status() {
    const out=this.host?.querySelector(".sd-foot");
    if(out)out.textContent=(this.dirty?"未保存の変更あり　":"")+
      (this.mode==="route"?"地形はこの階だけに適用されます。":"同じ人物でも、階ごとに会話を変えられます。");
  }
  private attempt(fn:()=>void):boolean {
    try{fn();return true;}
    catch(error){
      const message = error instanceof StudioIssue && error.details?.length ? error.details[0] : "";
      this.hooks.notice((error as Error).message+(message?"　"+message:""),true);
      return false;
    }
  }
  private syncText(){
    const notes=this.source.split(/\r?\n/).filter(line=>line.trimStart().startsWith("#"));
    this.source=[...notes,dialogueText(this.lines)].join("\n");
    this.dirty=true;
    this.status();
  }
  private input(el:HTMLTextAreaElement|HTMLInputElement){
    if(!el.dataset.scene)return;
    const [op,index]=el.dataset.scene.split(":");
    const i=Number(index);
    if(op==="script"){this.source=el.value; this.dirty=true; this.status();return;}
    if(op==="x" || op==="y"){
      this.pin=i;
      this.marks[i].at![op]=el.value==="" ? NaN : Number(el.value);
      this.dirty=true; this.draw(); this.status(); return;
    }
    if(op==="text") {
      this.current.text=el.value.replace(/[\r\n]+/g," ");
      const title=this.host?.querySelector('.sd-index [data-story="line:'+this.line+'"] span');
      if(title)title.textContent=compact(this.current.text)||"未入力";
    }
    else if(op==="label") this.current.answers[i].label=el.value;
    else if(op==="amount") this.current.answers[i].gift!.amount=Number(el.value);
    else return;
    this.syncText();
  }

  private prune() {
    const reachable=new Set([1]);
    for(const node of this.lines) if(reachable.has(node.id)) for(const reply of node.answers) reachable.add(reply.next);
    this.lines=this.lines.filter(n=>reachable.has(n.id));
  }
  private select(el:HTMLSelectElement) {
    if(!el.dataset.scene)return;
    const [op,index]=el.dataset.scene.split(":");
    const i=Number(index), value=el.value;
    if(op==="scenario"||op==="floor"||op==="speaker") {
      if(!this.flush()){el.value=String(this[op]);return;}
      if(op==="scenario"){this.scenario=value;this.floor=1;}
      if(op==="floor")this.floor=+value;
      if(op==="speaker")this.speaker=+value;
      this.load(); this.render('[data-scene="'+op+'"]');return;
    }
    if(op==="tile"){
      this.marks[i].tileId=value;
      this.pin=i;this.dirty=true;
    }else{
      const a=this.current.answers[i];
      if(op==="next"){
        this.undo=structuredClone(this.lines);
        a.next=+value;this.prune();
      }else if(op==="gift"){
        if(!value) delete a.gift;
        else a.gift={kind:value as Gift["kind"], amount:value==="item"?numberOf(this.catalog.pack.entities.find(e=>e.item)?.id ?? "item-001"):10};
      }else if(op==="item") a.gift!.amount=+value;
      this.syncText();
    }
    this.render('[data-scene="'+el.dataset.scene+'"]');
  }
  private parse(){
    if (this.source.trim()==="-") return [{id:1,text:this.person?.person?.speech ?? "よい旅を。",answers:[]}];
    return readDialogue(this.source);
  }
  private action(code:string) {
    const [op,n]=code.split(":");
    if(op==="reset"){this.load();this.render();this.hooks.notice("保存した状態に戻しました。");return;}
    if(op==="save"||op==="play"){
      if(!this.flush())return;
      if(op==="play"){
        this.hooks.audition({...this.hooks.trial(),player:this.adventure.playerDefinitionId,scenario:this.scenario,floor:this.floor});
      }else{this.render();this.hooks.notice("この階の設定を工房に保存しました。");}
      return;
    }
    if(op==="check"){
      const scene=this.parse();
      this.hooks.notice("セリフ"+scene.length+"件、返答"+scene.reduce((n,s)=>n+s.answers.length,0)+"件。分岐はすべてつながっています。");return;
    }
    if(op==="talk"||op==="script"||op==="route"){
      if(this.mode===op)return;
      if(op==="route"||this.mode==="route"){
        if(!this.flush())return;
        this.load();
      }else if(op==="talk"){
        this.lines=this.parse(); this.line=1;
      }
      this.mode=op; this.render();return;
    }
    if(op==="place"){this.newMark();return;}
    if(op==="pin"){this.pin=+n;this.render();return;}
    if(op==="del"){
      this.marks.splice(+n,1);this.pin=Math.max(0,Math.min(this.pin,this.marks.length-1));
      this.dirty=true; this.render();return;
    }
    if(op==="home"||op==="line"){
      this.line=op==="line"?+n:1;
      this.render('.sd-speech [data-scene="text"]');return;
    }
    if(op==="undo"){
      if(!this.undo)return;
      this.lines=this.undo;this.undo=undefined;
      if(!this.current)this.line=1;
    }else if(op==="add"){
      const node=this.current;
      const id=this.lines.at(-1)!.id+1;
      if(node.answers.length>=MAX_ANSWERS||id>MAX_LINES)return;
      this.undo=structuredClone(this.lines);
      node.answers.push({label:"返答"+(node.answers.length+1),next:id});
      this.lines.push({id,text:"ここに続きのセリフを書きます。",answers:[]});
      this.syncText();
      this.render('[data-scene="label:'+(node.answers.length-1)+'"]');
      this.host!.querySelector<HTMLInputElement>('input:focus')?.select();
      return;
    }else if(op==="remove"){
      this.undo=structuredClone(this.lines);
      this.current.answers.splice(+n,1);
      this.prune();
    }else return;
    this.syncText();this.render();
  }
  flush():boolean {
    if(!this.dirty)return true;
    return this.attempt(()=>{
      if(this.mode==="route"){
        const {map}=this;
        if(map.kind==="fixed")for(const [i,{at}] of this.marks.entries()){
          if(!at || !this.available(map,at.x,at.y,i))throw new Error("地形"+(i+1)+" の位置が不正か、すでに使われています。");
        }
        for(const {tileId} of this.marks){
          const link=linkOf(this.catalog.tiles.get(tileId),this.adventure.goalTileId);
          if(link && travelTo(link.to,this.floor,this.adventure.floors.length)===undefined)
            throw new Error("この階からは使えない行き先があります。別のタイルを選んでください。");
        }
        this.hooks.commit(commitEncounters(this.hooks.project(),this.scenario,this.floor,this.floor,{features:this.marks}));
      }else{
        this.parse();
        this.hooks.commit(commitDialogue(this.hooks.project(),this.scenario,this.floor,this.speaker,this.source));
      }
      this.loaded=this.hooks.project();
      this.dirty=false;
      this.undo=undefined;
      this.status();
    });
  }
}
