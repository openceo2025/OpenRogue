import {isArrow,padFocus,steerFocus,type PadKey} from "./pad";
import {escapeHtml as h} from "./hud";
type Control=HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement;
const ROWS=[
  ["あいうえお","かきくけこ","さしすせそ","たちつてと","なにぬねの","はひふへほ","まみむめも","やゆよ","らりるれろ","わをんー"],
  ["アイウエオ","カキクケコ","サシスセソ","タチツテト","ナニヌネノ","ハヒフヘホ","マミムメモ","ヤユヨ","ラリルレロ","ワヲンー"],
  ["ABCDEFGH","IJKLMNOP","QRSTUVWX","YZ012345","6789・！？"],
].map(rows=>[...rows.join("")]);
type Edit={control:Control;value:string;page:number};

export class PadForm {
  private current?:Edit;
  private layer?:HTMLElement;
  constructor(private readonly root:HTMLElement) {}
  get open(){return !!this.current;}

  begin(control:Control):void {
    const value=control instanceof HTMLInputElement&&control.type==="number"&&!control.value
      ? control.min||"0":control.value;
    this.current={control,value,page:0};
    this.render();
  }

  key(k:PadKey):void {
    const edit=this.current,layer=this.layer;
    if(!edit||!layer)return;
    if(k==="b"){this.close(false);return;}
    if(k==="start"){this.close(true);return;}
    if(edit.control instanceof HTMLInputElement&&edit.control.type==="number"){
      if(k==="a"){this.close(true);return;}
      if(k==="x"&&!edit.control.required){this.number(undefined);return;}
      const step={left:-1,right:1,up:10,down:-10,l:-100,r:100}[k as string];
      if(step!==undefined)this.number(step);
    }else if(isArrow(k)){
      steerFocus(layer,k);
    }else if(k==="a"){
      const node=document.activeElement;
      if(node instanceof HTMLElement&&layer.contains(node))node.click();
    }else if(k==="x"){
      this.text("erase");
    }else if(k==="l"||k==="r"){
      if(edit.control instanceof HTMLSelectElement){
        const area=layer.querySelector(".pf-options");
        area?.scrollBy({top:k==="l"?-200:200});
        const nodes=[...layer.querySelectorAll<HTMLElement>(".pf-options button")];
        const index=nodes.indexOf(document.activeElement as HTMLElement);
        padFocus(layer,nodes[Math.min(nodes.length-1,Math.max(0,index+(k==="l"?-6:6)))]);
      }else{
        edit.page=(edit.page+(k==="l"?2:1))%3;
        this.render();
      }
    }
  }

  close(apply:boolean):void{
    const edit=this.current;
    if(!edit)return;
    this.layer?.remove();
    this.current=undefined;this.layer=undefined;
    if(apply&&edit.control.isConnected){
      edit.control.value=edit.value;
      edit.control.dispatchEvent(new Event("input",{bubbles:true}));
      edit.control.dispatchEvent(new Event("change",{bubbles:true}));
    }
    if(edit.control.isConnected)padFocus(this.root,edit.control);
    else if(edit.control.id){
      const replacement=document.getElementById(edit.control.id);
      if(replacement&&this.root.contains(replacement))padFocus(this.root,replacement);
    }else if(edit.control.name){
      const replacement=[...this.root.querySelectorAll<Control>("input,select,textarea")].find(node=>node.name===edit.control.name);
      if(replacement)padFocus(this.root,replacement);
    }
  }

  private number(by:number|undefined):void{
    const e=this.current!;
    const c=e.control as HTMLInputElement;
    const min=c.min!==""?Number(c.min):0,max=c.max!==""?Number(c.max):9999;
    e.value=by===undefined?"":String(Math.min(max,Math.max(min,Number(e.value||0)+by)));
    this.output();
  }

  private output():void{
    const out=this.layer?.querySelector("output");
    if(out)out.textContent=this.current?.value||"未設定";
  }

  private text(key:string):void{
    const e=this.current;
    if(!e||e.control instanceof HTMLSelectElement)return;
    const chars=[...e.value];
    const length=e.control.maxLength<0?200:e.control.maxLength;
    if(key==="clearall")chars.splice(0);
    else if(key==="erase")chars.pop();
    else if(key==="dakuten"||key==="handakuten"){
      if(chars.length)chars[chars.length-1]=(chars[chars.length-1]+(key==="dakuten"?"\u3099":"\u309a")).normalize("NFC");
    }else if(key==="small"){
      const from="あいうえおつやゆよわアイウエオツヤユヨワ";
      const to="ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ";
      const n=from.indexOf(chars.at(-1)??"!");
      if(n>=0)chars[chars.length-1]=to[n];
    }else if(e.value.length+key.length<=length)chars.push(key);
    e.value=chars.join("").slice(0,length);
    this.output();
  }

  private render():void{
    const e=this.current!;
    const existing=this.layer;
    const layer=this.layer=existing??document.createElement("div");
    layer.className="pad-form";
    layer.setAttribute("role","dialog");
    layer.setAttribute("aria-modal","true");
    layer.setAttribute("aria-label","ゲームパッド入力");
    const numeric=e.control instanceof HTMLInputElement&&e.control.type==="number";
    const opts=e.control instanceof HTMLSelectElement?[...e.control.options].filter(o=>!o.disabled):undefined;
    const screen=numeric?`<p>← → で1・↑ ↓ で10・L R で100ずつ変更</p>
      <div class="pf-number"><button type="button" data-pf="-1">−</button><output></output><button type="button" data-pf="1">＋</button></div>
      ${e.control.required?"":`<button type="button" data-pf="clear">未設定にする</button>`}`:
      opts?`<div class="pf-options">${opts.map((o,i)=>`<button type="button" data-pf="opt${i}" aria-pressed="${o.value===e.value}">${h(o.label)}</button>`).join("")}</div>`:
      `<div class="pf-mode"><button data-pf="mode0" type="button" aria-pressed="${e.page===0}">ひらがな</button><button data-pf="mode1" type="button" aria-pressed="${e.page===1}">カタカナ</button><button data-pf="mode2" type="button" aria-pressed="${e.page===2}">英数</button></div>
      <output></output><div class="pf-kana">${ROWS[e.page].map(c=>`<button type="button" data-pf="text${h(c)}">${h(c)}</button>`).join("")}</div>
      <div class="pf-mode">${[[" ","空白"],["dakuten","濁点"],["handakuten","半濁点"],["small","小文字"],["erase","1文字戻す"],["clearall","全文消す"]].map(([k,n])=>`<button type="button" data-pf="text${k}">${n}</button>`).join("")}</div>`;
    layer.innerHTML=`<div class="pf-card"><strong>${numeric?"数値を変更":opts?"項目を選択":"画面キーボード"}</strong>${screen}
      <footer><span>十字キーで選ぶ · B 戻る ${opts?"": "· START 確定"}</span><button type="button" data-pf="cancel">取消</button>
      ${opts?"":'<button type="button" data-pf="ok">確定</button>'}</footer></div>`;
    if(!existing)this.root.append(layer);
    layer.onclick=(event)=>{
      const button=(event.target as HTMLElement).closest<HTMLButtonElement>("[data-pf]");
      if(!button)return;
      const op=button.dataset.pf!;
      if(op==="cancel")this.close(false);
      else if(op==="ok")this.close(true);
      else if(op==="clear")this.number(undefined);
      else if(op==="1"||op==="-1")this.number(Number(op));
      else if(op.startsWith("mode")){e.page=Number(op.at(-1));this.render();}
      else if(op.startsWith("opt")){e.value=opts![Number(op.slice(3))].value;this.close(true);}
      else if(op.startsWith("text"))this.text(op.slice(4));
    };
    this.output();
    padFocus(layer,numeric?layer.querySelector<HTMLElement>("[data-pf=ok]")??undefined:
      opts ? layer.querySelector<HTMLElement>('[aria-pressed=true]')??undefined : layer.querySelector<HTMLElement>(".pf-kana button")??undefined);
  }
}
