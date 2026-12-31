import { StoryDesk } from "./studioStory";
import { TileForm } from "./tileForm";
import {GameEngine} from "../core/GameEngine";
import {commitEncounters,commitScore,commitTile,editableDrawing,numberOf,trialContent,type Project,type Trial} from "../core/studio";
import type {FloorDefinition,SpawnEntry} from "../core/types";
import type {Drawing} from "../core/workbook/edit";
import {MAX_BARS,PITCHES,VOICES,emptyScore,resizeScore,scoreURL,scoreWav,starterScore,type Score,type Voice} from "../core/score";
import {escapeHtml as h} from "./hud";
import {ArtLibrary} from "./art";
import {optionList} from "./studioFields";
import {StudioArt} from "./studioArt";
import {isArrow,padFocus,type PadKey} from "./pad";
export type ExtraPane="tiles"|"floors"|"music"|"story";
type Hooks={ project:()=>Project; trial:()=>Trial; commit:(p:Project)=>void; notice:(text:string,bad?:boolean)=>void;
  score:()=>Score; saveScore:(score:Score)=>void; audition:(trial:Trial)=>void };
const LABEL: Record<Voice,string>={pulse:"主旋律",bass:"低音",drums:"打楽器"};
const PERC=["キック","スネア","ハイハット"];
const tempo=(n:number)=>Math.max(50,Math.min(220,n));
type Tables=Pick<FloorDefinition,"enemySpawns"|"itemSpawns"|"enemies"|"items">;

export class StudioExtras {
  private pane?:ExtraPane;
  private story: StoryDesk;
  private rules?:TileForm;
  private tileId="tile-001";
  private tileDrawing?:Drawing;
  private art?:StudioArt;
  private scenario="scenario-002";
  private first=1;
  private last=1;
  private table?:Tables;
  private music?:Score;
  private musicNo = 0;
  private musicName = "";
  private readonly scoreDrafts = new Map<number, {score:Score; name:string}>();
  private undo:Score[]=[];
  private voice:Voice="pulse";
  private bar=0;
  private pitch=0;
  private step=0;
  private grid=false;
  private player?:HTMLAudioElement;
  private timer?:number;
  constructor(private readonly studio:HTMLElement,private readonly hooks:Hooks) {this.story=new StoryDesk(hooks);}
  get dirty(){return this.story.dirty || !!this.tileDrawing || !!this.rules?.dirty;}
  flush():boolean{
    if(this.pane==="story")return this.story.flush();
    if(this.pane==="tiles"&&(this.tileDrawing||this.rules?.dirty)){
      this.host?.querySelector<HTMLButtonElement>('[data-tile="save"]')?.click();
      return !this.tileDrawing && !this.rules?.dirty;
    }
    return true;
  }
  get host(){return this.studio.querySelector<HTMLElement>("#studio-extra");}

  reset():void{this.close();this.story.reset();this.rules=undefined;this.music=undefined;this.musicNo=0;this.musicName="";this.scoreDrafts.clear();this.undo=[];this.table=undefined;this.tileDrawing=undefined;this.bar=0;}
  close():void{this.stopAudio();this.grid=false;this.art=undefined;this.pane=undefined;}
  refresh(pane:ExtraPane):void{
    if(this.pane!==pane)this.close();
    this.pane=pane;
    if(pane==="tiles")this.tiles();
    if(pane==="story" && this.host)this.story.show(this.host);
    if(pane==="floors")this.floors();
    if(pane==="music")this.compose();
  }
  pad(key:PadKey):boolean{
    if(this.pane==="tiles"&&this.art?.pad(key))return true;
    if(key==="start"&&this.pane){
      const selector=this.pane==="story"?"[data-story=save]":this.pane==="tiles"?"[data-tile=save]":this.pane==="floors"?"[data-floor=save]":"[data-music=save]";
      this.host?.querySelector<HTMLButtonElement>(selector)?.click();return true;
    }
    if(this.pane!=="music")return false;
    if(!this.grid){
      if(key!=="a"||!(document.activeElement as HTMLElement)?.matches("[data-step]"))return false;
      this.step=Number((document.activeElement as HTMLElement).dataset.step);
      this.grid=true;
      this.compose();
      this.focusStep();
      return true;
    }
    if(key==="left"||key==="right")this.step=(this.step+(key==="right"?1:15))%16;
    else if(key==="up"||key==="down")this.pitch=(this.pitch+(key==="up"?1:this.pitchLabels.length-1))%this.pitchLabels.length;
    else if(key==="a")this.note(this.step);
    else if(key==="x")this.restore();
    else if(key==="y")this.playAudio();
    else if(key==="b")this.grid=false;
    else if(key==="l"||key==="r")this.selectBar(this.bar+(key==="r"?1:-1));
    this.compose();
    this.focusStep();
    return true;
  }
  private focusStep(){const node=this.host?.querySelector<HTMLElement>(`[data-step="${this.step}"]`);if(node)padFocus(this.studio,node);}

  private tiles():void{
    const host=this.host;
    if(!host)return;
    const {catalog}=this.hooks.project().content;
    const library=new ArtLibrary(catalog.pack);
    const tiles=catalog.pack.tiles.filter(t=>catalog.pack.art[t.artKey]||t.id===this.tileId);
    const tile=catalog.tiles.get(this.tileId);
    if(!tile)return;
    host.innerHTML=`<section class="st-feature-title"><small>TILE ATELIER</small><h2>地形タイル</h2><p>地形の絵と、歩行・投げ物の通り方を編集します。階段や罠は行き先も設定できます。</p></section>
      <div class="st-tile-layout"><section>
        <label class="st-field">タイル<select id="st-tile">
        ${optionList(tiles.map(t=>[t.id,`#${numberOf(t.id)} ${t.name}`]),tile.id)}</select></label>
        <div id="sd-tile-rules"></div>
        <div class="st-tile-preview" aria-label="連続配置のプレビュー"></div>
        <p class="st-help">同じタイルを並べたところ。試遊室では石の床・青い壁・階段をすぐ確認できます。</p>
        <button type="button" data-tile="save" class="st-primary">タイルを保存</button>
        <button type="button" data-tile="reset">未保存を戻す</button>
      </section><div id="st-tile-art"></div></div>`;
    this.rules = new TileForm(tile);
    this.rules.mount(host.querySelector<HTMLElement>("#sd-tile-rules")!);
    const preview=()=>{
      const node=host.querySelector(".st-tile-preview")!;
      if(!this.tileDrawing){
        node.innerHTML=library.spriteHtml(tile.artKey,"tile",40).repeat(16);
      }else{
        const canvas=document.createElement("canvas");
        const {size,frames}=this.tileDrawing;
        canvas.width=size;canvas.height=size;
        const ctx=canvas.getContext("2d")!;
        for(let y=0;y<size;y++)for(let x=0;x<size;x++){
          const k=frames[0][y][x]; const color=k&&this.hooks.project().palette.get(k);
          if(color){ctx.fillStyle=color;ctx.fillRect(x,y,1,1);}
        }
        node.replaceChildren(...Array.from({length:16},()=>{const c=canvas.cloneNode() as HTMLCanvasElement;c.getContext("2d")!.drawImage(canvas,0,0);return c;}));
      }
    };
    preview();
    this.art=new StudioArt(host.querySelector<HTMLElement>("#st-tile-art")!,this.tileDrawing??editableDrawing(catalog.pack.art[tile.artKey],this.hooks.project().palette),
      this.hooks.project().palette,d=>{this.tileDrawing=d;preview();});
    host.querySelector<HTMLSelectElement>("#st-tile")!.onchange=(event)=>{
      if(this.tileDrawing||this.rules?.dirty){(event.target as HTMLSelectElement).value=this.tileId;this.hooks.notice("先にタイルを保存するか、未保存を戻してください。");return;}
      this.tileId=(event.target as HTMLSelectElement).value;this.tiles();padFocus(this.studio,host.querySelector("#st-tile")!);
    };
    host.querySelector<HTMLButtonElement>('[data-tile="save"]')!.onclick=()=>{
      if(!this.tileDrawing&&!this.rules?.dirty){this.hooks.notice("地形かドット絵を変更してください。");return;}
      try{this.hooks.commit(commitTile(this.hooks.project(),numberOf(tile.id),this.tileDrawing,this.rules?.dirty?this.rules.read():undefined));this.tileDrawing=undefined;
        this.hooks.notice(`「${this.hooks.project().content.catalog.tiles.get(tile.id)?.name ?? tile.name}」を保存しました。`);this.tiles();padFocus(this.studio,host.querySelector('[data-tile="save"]')!);
      }catch(error){this.hooks.notice(String(error),true);}
    };
    host.querySelector<HTMLButtonElement>('[data-tile="reset"]')!.onclick=()=>{this.tileDrawing=undefined;this.tiles();padFocus(this.studio,host.querySelector("#st-tile")!);};
  }

  private loadTable():void{
    const f=this.hooks.project().content.catalog.scenarios.get(this.scenario)?.floors[this.first-1];
    if(f)this.table=structuredClone({enemySpawns:f.enemySpawns,itemSpawns:f.itemSpawns,enemies:f.enemies,items:f.items});
  }
  private floors():void{
    const host=this.host;
    if(!host)return;
    const {catalog}=this.hooks.project().content;
    const scenarios=catalog.pack.scenarios.filter(s=>s.listed||s.id===catalog.pack.entryScenarioId);
    const scenario=scenarios.find(s=>s.id===this.scenario)??scenarios[0];
    if(!scenario)return;
    this.scenario=scenario.id;
    if(!this.table)this.loadTable();
    if(!this.table)return;
    const {table}=this;
    const parts: Array<["enemy"|"item",keyof Tables,"enemies"|"items",string]>=[
      ["enemy","enemySpawns","enemies","敵"],["item","itemSpawns","items","道具"]
    ];
    const opts=(kind:"enemy"|"item",id?:string)=>optionList(catalog.pack.entities.filter(e=>e.kind===kind&&
      this.hooks.project().occupied[kind].has(numberOf(e.id))).map(e=>[e.id,`#${numberOf(e.id)} ${e.name}`]),id);
    host.innerHTML=`<section class="st-feature-title"><small>ENCOUNTER TABLE</small><h2>階ごとの出現テーブル</h2>
        <p>指定した階の範囲だけに反映。重みは候補の中の相対値です。</p></section>
      <div class="st-range">
        <label class="st-field">ダンジョン<select id="st-floor-scenario">${optionList(scenarios.map(s=>[s.id,s.name]),this.scenario)}</select></label>
        <label class="st-field">開始階<input id="st-first" type="number" min="1" max="${scenario.floors.length}" value="${this.first}" required></label>
        <label class="st-field">終了階<input id="st-last" type="number" min="1" max="${scenario.floors.length}" value="${this.last}" required></label>
        <button data-floor="load" type="button">開始階の設定を読む</button>
      </div>
      ${parts.map(([kind,k,count,label])=>{
        const entries=table[k] as SpawnEntry[];
        const total=entries.reduce((sum,e)=>sum+e.weight,0);
        return `<fieldset class="st-group st-table"><legend>${label}の候補</legend>
          <label class="st-field">初期配置数<input id="st-count-${kind}" type="number" required min="0" max="100" value="${table[count]}"></label>
          <div class="st-weight-head"><span>レコード</span><span>重み</span><span>比率</span></div>
          ${entries.map((e,i)=>`<div class="st-weight">
          <select id="st-entry-${kind}-${i}" data-spawn="${kind}:${i}" aria-label="${label}の候補 ${i+1}">${opts(kind,e.definitionId)}</select>
          <input id="st-weight-${kind}-${i}" type="number" required min="1" max="10000" data-weight="${kind}:${i}" value="${e.weight}" aria-label="候補${i+1}の重み">
          <output>${total?Math.round(e.weight/total*100):0}%</output><button type="button" data-remove="${kind}:${i}" aria-label="候補${i+1}を削除">削除</button></div>`).join("")}
          <button type="button" data-add="${kind}"${entries.length>=24?" disabled":""}>＋ ${label}を追加</button></fieldset>`;
      }).join("")}
      <div class="st-extra-buttons"><button type="button" class="st-primary" data-floor="save">指定階に保存</button>
      <button data-floor="peek" type="button">この階の出現サンプル</button>
      <button data-floor="play" type="button">保存して開始階を試遊</button></div><p id="st-encounters" aria-live="polite"></p>`;
    const run=(selector:string,work:()=>void)=>{host.querySelector<HTMLButtonElement>(selector)!.onclick=()=>{try{work();}catch(error){this.hooks.notice(String(error),true);}};};
    const entries=(kind:string)=>kind==="enemy"?table.enemySpawns:table.itemSpawns;
    const number=(selector:string)=>host.querySelector<HTMLInputElement>(selector)!.valueAsNumber;
    const sync=()=>{
      for(const i of host.querySelectorAll<HTMLInputElement>("input[type=number]"))if(!i.reportValidity())throw new Error("範囲内の整数を入力してください。");
      this.first=number("#st-first");this.last=number("#st-last");
      table.enemies=number("#st-count-enemy");table.items=number("#st-count-item");
      for(const e of host.querySelectorAll<HTMLSelectElement>("[data-spawn]")){const [k,i]=e.dataset.spawn!.split(":");entries(k)[+i].definitionId=e.value;}
      for(const e of host.querySelectorAll<HTMLInputElement>("[data-weight]")){const [k,i]=e.dataset.weight!.split(":");entries(k)[+i].weight=e.valueAsNumber;}
    };
    const syncValid=()=>{if([...host.querySelectorAll<HTMLInputElement>("input[type=number]")].every(i=>i.validity.valid))sync();};
    for(const node of host.querySelectorAll<HTMLInputElement>("#st-first,#st-last,#st-count-enemy,#st-count-item")){
      node.onchange=syncValid;
    }
    for(const node of host.querySelectorAll<HTMLSelectElement>("[data-spawn]"))node.onchange=syncValid;
    for(const el of host.querySelectorAll<HTMLInputElement>("[data-weight]"))el.onchange=()=>{
      if(!el.validity.valid)return;
      const [kind,index]=el.dataset.weight!.split(":");
      entries(kind)[Number(index)].weight=el.valueAsNumber;
      const total=entries(kind).reduce((sum,e)=>sum+e.weight,0);
      for(const n of host.querySelectorAll<HTMLInputElement>(`[data-weight^="${kind}:"]`)){
        const i=Number(n.dataset.weight!.split(":")[1]);
        n.parentElement?.querySelector("output")?.replaceChildren(`${Math.round(entries(kind)[i].weight/total*100)}%`);
      }
    };
    for(const el of host.querySelectorAll<HTMLButtonElement>("[data-add],[data-remove]"))el.onclick=()=>{
      try{sync();const [kind,index]=(el.dataset.add??el.dataset.remove)!.split(":");
        if(el.dataset.add){
          const list=entries(kind);
          const id=catalog.pack.entities.find(e=>e.kind===kind&&this.hooks.project().occupied[e.kind].has(numberOf(e.id))&&!list.some(x=>x.definitionId===e.id))?.id;
          if(!id)throw new Error("追加できる候補がありません。");
          list.push({definitionId:id,weight:1});
        }else entries(kind).splice(Number(index),1);
        this.floors();
        padFocus(this.studio,host.querySelector(`[data-add="${kind}"]`)!);
      }catch(error){this.hooks.notice(String(error),true);}
    };
    host.querySelector<HTMLSelectElement>("#st-floor-scenario")!.onchange=(event)=>{
      this.scenario=(event.target as HTMLSelectElement).value;this.first=this.last=1;this.loadTable();this.floors();
      padFocus(this.studio,host.querySelector("#st-floor-scenario")!);
    };
    run('[data-floor="load"]',()=>{this.first=number("#st-first");this.last=number("#st-last");this.loadTable();this.floors();padFocus(this.studio,host.querySelector('[data-floor="load"]')!);});
    const staged=()=>{sync();return commitEncounters(this.hooks.project(),this.scenario,this.first,this.last,table);};
    run('[data-floor="save"]',()=>{this.hooks.commit(staged());this.hooks.notice(`${this.first}〜${this.last}階の出現テーブルを保存しました。`);});
    run('[data-floor="peek"]',()=>{
      const next=staged();
      const t={...this.hooks.trial(),score:undefined,scenario:this.scenario,floor:this.first};
      const run=trialContent(next,t);
      const snap=new GameEngine(run.catalog,t.scenario!,{seed:t.seed}).snapshot();
      const names=snap.entities.filter(e=>e.kind!=="player").map(e=>e.name);
      host.querySelector("#st-encounters")!.textContent=`シード${t.seed}で開始時に出現：${names.join("、")||"なし"}（保存前の設定も反映）`;
    });
    run('[data-floor="play"]',()=>{this.hooks.commit(staged());this.hooks.audition({...this.hooks.trial(),scenario:this.scenario,floor:this.first});});
  }

  private get pitchLabels(){return this.voice==="drums"?PERC:PITCHES;}
  private selectBar(bar:number){this.bar=Math.max(0,Math.min(this.song.bars-1,bar));}
  private get song(){return this.music??=structuredClone(this.hooks.score());}
  private checkpoint(){this.undo.push(structuredClone(this.song));if(this.undo.length>40)this.undo.shift();}
  private restore(){const last=this.undo.pop();if(last){this.stopAudio();this.music=last;this.selectBar(this.bar);}}
  private note(i:number){
    this.checkpoint();this.stopAudio();
    const k=this.bar*16+i,notes=this.song.tracks[this.voice];
    notes[k]=notes[k]===this.pitch?null:this.pitch;
  }
  switchSong(no:number) {
    const row = this.hooks.project().content.catalog.pack.music?.find(t => numberOf(t.id) === no);
    if (no && !row) return;
    this.stopAudio();
    this.scoreDrafts.set(this.musicNo, {score:this.song, name:this.musicName});
    const draft = this.scoreDrafts.get(no);
    this.musicNo = no;
    this.musicName = draft?.name ?? row?.name ?? "";
    this.music = draft?.score ?? structuredClone(row?.score ?? this.hooks.score());
    this.undo = [];
    this.bar = 0;
    this.step = 0;
    this.grid = false;
  }

  private saveSong(){
    if (!this.musicNo) return this.hooks.saveScore(structuredClone(this.song));
    try {
      const project = commitScore(this.hooks.project(),this.musicNo,this.musicName,this.song);
      this.hooks.commit(project);
      this.hooks.notice("曲 #"+this.musicNo+"「"+this.musicName+"」を工房の music シートに保存しました。");
    } catch (error) {
      this.hooks.notice(error instanceof Error ? error.message : "曲を保存できませんでした。",true);
    }
  }
  private stopAudio(){if(this.player){this.player.pause();this.player.removeAttribute("src");this.player=undefined;}window.clearInterval(this.timer);this.timer=undefined;}
  private playAudio(){
    if(this.player){this.stopAudio();this.compose();return;}
    const player=this.player=new Audio(scoreURL(this.song));
    player.loop=true;player.volume=.68;
    player.play().then(()=>{
      if(this.player!==player)return;
      this.timer=window.setInterval(()=>{
        const pos=Math.floor(player.currentTime*this.song.bpm/15);
        for(const el of this.host?.querySelectorAll<HTMLElement>("[data-step]")??[])el.classList.toggle("playing",Math.floor(pos/16)===this.bar&&pos%16===+el.dataset.step!);
      },55);
    }).catch(()=>{
      if(this.player!==player)return;
      this.stopAudio();this.compose();
      this.hooks.notice("音が許可されていません。ブラウザで一度「試聴」をタップすると再生できます。",true);
    });
    this.compose();
  }
  private compose():void{
    const host=this.host;
    if(!host)return;
    const {song,pitchLabels}=this;
    const scores = this.hooks.project().content.catalog.pack.music ?? [];
    const selected = this.musicNo;
    const options: Array<readonly [number,string]> = [[0,"試遊専用の曲"], ...scores.map(row =>
      [numberOf(row.id), "#"+row.id.slice(-3)+" "+row.name] as const)];
    host.innerHTML=`<section class="st-feature-title"><small>音楽工房</small><h2>BGM作曲</h2>
      <p>${selected?"保存すると、この番号を使う階の音楽が変わります。上書き用 .fods に含まれます。":"試遊専用は作品ファイルに保存します。番号を選ぶとその曲の楽譜が開きます。"}</p></section>
      <div class="st-song-row">
        <label class="st-field">編集する曲<select id="st-music-slot">${optionList(options,selected)}</select></label>
        ${selected?`<label class="st-field">曲名<input type="text" id="st-music-name" maxlength="60" value="${h(this.musicName)}"></label>`:""}
      </div>
      <div class="st-music-settings"><label class="st-field">テンポ (BPM)<input id="st-bpm" type="number" required min="50" max="220" value="${song.bpm}"></label>
        <label class="st-field">小節数<select id="st-song-bars">${optionList(Array.from({length:MAX_BARS},(_,i)=>[i+1,`${i+1}小節`]),song.bars)}</select></label>
        <label class="st-field">編集する小節<select id="st-song-bar">${optionList(Array.from({length:song.bars},(_,i)=>[i,`${i+1} / ${song.bars}`]),this.bar)}</select></label>
      </div>
      <div class="st-voices">${VOICES.map(v=>`<button type="button" data-voice="${v}" aria-pressed="${v===this.voice}">${LABEL[v]}</button>`).join("")}</div>
      <label class="st-pitch">音の高さ・音色<select id="st-pitch">${optionList(pitchLabels.map((l,i)=>[i,l]),this.pitch)}</select></label>
      <div class="st-sequencer${this.grid?" pad-editing":""}">${song.tracks[this.voice].slice(this.bar*16,this.bar*16+16).map((n,i)=>`
      <button type="button" data-step="${i}" class="${i%4===0?"marker ":""}${n===null?"rest":"note"}" title="${i+1}拍目" aria-label="${i+1}: ${n===null?"休符":pitchLabels[n]}"><small>${i+1}</small><b>${n===null?"·":pitchLabels[n]}</b></button>`).join("")}</div>
      <p class="st-help">Aで譜面を操作。←→ ステップ、↑↓ 音、A 置く／消す、X 戻す、Y 試聴、L/R 小節、B 譜面を出る。</p>
      <div class="st-extra-buttons"><button type="button" data-music="play">${this.player?"試聴を止める":"▶ 試聴"}</button>
        <button type="button" data-music="starter">見本を入れる</button>
        <button type="button" data-music="clear">空の曲にする</button>
        <button type="button" data-music="undo">一手戻す</button>
        <button type="button" data-music="wav">WAV 書出</button>
        <button type="button" class="st-primary" data-music="save">BGMを保存</button></div>`;
    const rerender=(sel:string)=>{this.compose();const el=host.querySelector<HTMLElement>(sel);if(el)padFocus(this.studio,el);};
    host.querySelector<HTMLSelectElement>("#st-music-slot")!.onchange=ev=>{
      this.switchSong(Number((ev.target as HTMLSelectElement).value));
      rerender("#st-music-slot");
    };
    const title = host.querySelector<HTMLInputElement>("#st-music-name");
    if (title) title.oninput=()=>{this.musicName=title.value;};
    host.querySelector<HTMLInputElement>("#st-bpm")!.onchange=(ev)=>{
      const value=(ev.target as HTMLInputElement).valueAsNumber;
      if(!Number.isFinite(value))return;
      this.checkpoint();this.stopAudio();song.bpm=tempo(Math.round(value));(ev.target as HTMLInputElement).value=String(song.bpm);
    };
    host.querySelector<HTMLSelectElement>("#st-song-bars")!.onchange=(ev)=>{this.checkpoint();this.stopAudio();resizeScore(song,+(ev.target as HTMLSelectElement).value);this.selectBar(this.bar);rerender("#st-song-bars");};
    host.querySelector<HTMLSelectElement>("#st-song-bar")!.onchange=(ev)=>{this.selectBar(+(ev.target as HTMLSelectElement).value);rerender("#st-song-bar");};
    host.querySelector<HTMLSelectElement>("#st-pitch")!.onchange=(ev)=>{this.pitch=+(ev.target as HTMLSelectElement).value;};
    for(const el of host.querySelectorAll<HTMLButtonElement>("[data-voice]"))el.onclick=()=>{this.voice=el.dataset.voice as Voice;this.pitch=0;rerender(`[data-voice="${this.voice}"]`);};
    for(const el of host.querySelectorAll<HTMLButtonElement>("[data-step]"))el.onclick=()=>{this.step=+el.dataset.step!;this.note(this.step);rerender(`[data-step="${this.step}"]`);};
    for(const el of host.querySelectorAll<HTMLButtonElement>("[data-music]"))el.onclick=()=>{
      const action=el.dataset.music;
      if(action==="play")this.playAudio();
      else if(action==="save")this.saveSong();
      else if(action==="undo")this.restore();
      else if(action==="wav"){
        const url=URL.createObjectURL(new Blob([scoreWav(this.song).buffer as ArrayBuffer],{type:"audio/wav"}));
        const a=document.createElement("a");a.href=url;a.download="open-rogue-bgm.wav";a.click();
        window.setTimeout(()=>URL.revokeObjectURL(url),10000);
      }
      else{this.checkpoint();this.stopAudio();this.music=action==="starter"?starterScore():emptyScore();this.bar=0;}
      rerender(`[data-music="${action}"]`);
    };
  }
}
