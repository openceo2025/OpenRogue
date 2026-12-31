import { CARRY, TERRAIN, destination, isHazard, isPortal, type Carry, type Terrain } from "../core/terrain";
import type { TileDefinition } from "../core/types";
import { escapeHtml as h } from "./hud";
import { optionList } from "./studioFields";

type Rules = Omit<TileDefinition,"artKey"|"id">;
const field = (name:string, input:string) => `<label class="st-field"><span>${name}</span>${input}</label>`;
const flags = [["no","通す"],["yes","止める"]] as const;
const blocked = (value?:boolean) => value===undefined ? "" : value ? "yes" : "no";

export function tileRuleForm(tile: Rules) {
  const kind=tile.terrain;
  const passage=isPortal(kind);
  const to=tile.toFloor ?? "+1";
  const mode = to==="exit" ? "exit" : to.startsWith("to ")?"to":to.startsWith("-")?"up":"down";
  const target = mode==="exit" ? 1 : Math.abs(Number(to.replace("to ","")));
  const modes=[["down","今の階から進む"],["up","今の階から戻る"],["to","指定の階へ"],["exit","冒険をクリア"]] as const;
  return `<div class="sd-rules">
    ${field("タイル名", `<input type="text" data-rule="name" maxlength="60" value="${h(tile.name)}" required>`)}
    ${field("地形の機能",`<select data-rule="terrain">${optionList([["","通常の床・壁"], ...Object.entries(TERRAIN)],kind)}</select>`)}
    <div class="sd-xy">
      ${field("歩行",`<select data-rule="blocks" ${passage||isHazard(kind)?"disabled":""}>${optionList(flags,blocked(tile.blocks))}</select>`)}
      ${field("投げ物・吹き飛び",`<select data-rule="blocksThrow">${optionList([["","歩行と同じ"],...flags],blocked(tile.blocksThrow))}</select>`)}
    </div>
    ${passage?`<div class="sd-xy">
      ${field("行き先",`<select data-rule="mode">${optionList(modes,mode)}</select>`)}
      ${mode!=="exit"?field(mode==="to"?"行き先の階":"移動する階数",`<input data-rule="target" type="number" min="1" max="${mode==="to"?255:254}" value="${target}" required>`):""}
    </div>
    ${field("通行条件",`<select data-rule="carry">${optionList(Object.entries(CARRY).filter(([key])=>kind!=="stairs" || key!=="allow"),tile.carry ?? (kind==="stairs"?"free":"allow"))}</select>`)}
    <p class="st-help">${kind==="stairs"?"乗ってから移動を選びます。":"踏んだときに自動で移動します。"}「会話・配置」で置きたい階を選べます。</p>`:""}
    ${isHazard(kind)?field(kind==="poison"?"毒のターン数":"踏んだときのダメージ",`<input data-rule="power" type="number" value="${tile.power ?? (kind==="magma"?10:kind==="poison"?3:4)}" min="1" max="255" required>`):""}
  </div>`;
}

export class TileForm {
  dirty=false;
  private area?: HTMLElement;
  constructor(private draft:Rules) {}
  mount(area:HTMLElement){
    this.area=area;
    area.innerHTML=tileRuleForm(this.draft);
    area.oninput=()=>{this.dirty=true;};
    area.onchange=e=>{
      const input=e.target as HTMLInputElement | HTMLSelectElement;
      const field=input.dataset.rule;
      if(!field)return;
      this.dirty=true;
      if(field==="terrain" || field==="mode"){
        const kind = this.value("terrain") as Terrain || undefined;
        const next = this.read(false);
        if(field==="terrain"){
          if(isPortal(kind) || isHazard(kind)){next.blocks=false;next.blocksThrow=false;}
          if(kind==="water" || kind==="abyss"){next.blocks=true;next.blocksThrow=false;}
          if(isHazard(kind))next.power=kind==="poison"?3:kind==="magma"?10:4;
          if(kind==="stairs" && next.carry==="allow")next.carry="free";
          if(kind && kind!=="stairs" && isPortal(kind))next.carry="allow";
        }
        this.draft=next;
        this.mount(area);
        area.querySelector<HTMLElement>(`[data-rule="${field}"]`)?.focus({preventScroll:true});
      }
    };
  }
  private value(key:string){
    return this.area?.querySelector<HTMLInputElement|HTMLSelectElement>(`[data-rule="${key}"]`)?.value ?? "";
  }
  read(validate=true):Rules {
    const terrain=this.value("terrain") as Terrain || undefined;
    const name=this.value("name").trim();
    const blocks=this.value("blocks")==="yes";
    const thrown=this.value("blocksThrow");
    if(validate && !name)throw new Error("タイル名を入力してください。");
    const data:Rules={name,blocks,terrain,blocksThrow:thrown ? thrown==="yes" : undefined};
    if(isPortal(terrain)){
      const mode=this.value("mode")||"down", n=this.value("target")||(validate?"":"1");
      const to=mode==="exit"?"exit":(mode==="to"?"to ":mode==="up"?"-":"+")+n;
      if(validate && !destination(to)) throw new Error("移動する階数か行き先の階を正しく指定してください。");
      data.toFloor=destination(to)??"+1";
      data.carry=this.value("carry") as Carry || (terrain==="stairs"?"free":"allow");
    }
    if(isHazard(terrain)){
      data.power=Number(this.value("power"));
      if(validate && (!Number.isInteger(data.power) || data.power<1 || data.power>255))throw new Error("効果の値は1〜255で指定してください。");
    }
    return data;
  }
}
