/** A portable, bounded chip-music clip. Each bar is 16 sixteenth notes. */
export type Voice = "pulse"|"bass"|"drums";
export const VOICES: Voice[] = ["pulse","bass","drums"];
export const PITCHES = ["ド","レ","ミ","ファ","ソ","ラ","シ","高いド"];
export const MAX_BARS = 4;
export interface Score { version: 1; bpm: number; bars: number; tracks: Record<Voice,(number|null)[]> }
export function emptyScore(): Score {
  return {version:1,bpm:116,bars:1,tracks:{pulse:Array(16).fill(null),bass:Array(16).fill(null),drums:Array(16).fill(null)}};
}
export function readScore(value: unknown): Score {
  if (!value || typeof value !== "object") throw new Error("曲の形式が違います。");
  const {version,bpm,bars,tracks} = value as Partial<Score>;
  if (version!==1 || !Number.isInteger(bpm) || bpm!<50 || bpm!>220 || !Number.isInteger(bars) || bars!<1 || bars!>MAX_BARS || !tracks) throw new Error("曲の拍数かテンポが不正です。");
  for (const v of VOICES) {
    if (!Array.isArray(tracks[v]) || tracks[v].length !== bars!*16 ||
     !tracks[v].every((p) => p === null || Number.isInteger(p) && p>=0 && p<(v==="drums"?3:PITCHES.length))) throw new Error("音符データが不正です。");
  }
  return {version:1,bpm:bpm!,bars:bars!,tracks:{pulse:[...tracks.pulse],bass:[...tracks.bass],drums:[...tracks.drums]}};
}
export function resizeScore(score: Score, bars: number): void {
  score.bars = Math.max(1,Math.min(MAX_BARS,bars));
  for (const v of VOICES) score.tracks[v]=Array.from({length:16*score.bars},(_,i)=>score.tracks[v][i]??null);
}
export function starterScore(): Score {
  const score=emptyScore();
  score.tracks.pulse=[0,null,2,null,4,null,5,4,2,null,4,null,1,null,0,null];
  score.tracks.bass=[0,null,null,null,0,null,null,null,5,null,null,null,4,null,null,null];
  score.tracks.drums=[0,null,2,null,1,null,2,null,0,null,2,null,1,null,2,2];
  return score;
}

const RATE=22050;
const SEMI=[0,2,4,5,7,9,11,12];
/** Deterministic PCM and compact mono WAV; Phaser can use the same output as its normal loop. */
export function scoreWav(score: Score): Uint8Array {
  const step=Math.round(RATE*60/score.bpm/4);
  const count=step*16*score.bars;
  const bytes=new Uint8Array(44+count*2);
  const d=new DataView(bytes.buffer);
  function tag(at:number,t:string){ for(let i=0;i<t.length;i++) bytes[at+i]=t.charCodeAt(i); }
  tag(0,"RIFF");d.setUint32(4,bytes.length-8,true);tag(8,"WAVEfmt ");d.setUint32(16,16,true);
  d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,RATE,true);d.setUint32(28,RATE*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);
  tag(36,"data");d.setUint32(40,count*2,true);
  let rand=2654435761;
  for(let i=0;i<count;i++){
    const phase=i%step;
    const t=phase/RATE;
    const k=Math.floor(i/step);
    const fade=Math.min(1,t/.006,(step-phase)/RATE/.018);
    let val=0;
    for(const v of VOICES){
      const pitch=score.tracks[v][k];
      if(pitch===null)continue;
      if(v==="drums"){
        rand=(Math.imul(rand,1664525)+1013904223)>>>0;
        const noise=rand/2147483648-1;
        val+=(pitch===0?.22*Math.sin(2*Math.PI*(48*t+(.09*(1-Math.exp(-65*t)))*12)) : noise*(pitch===1?.17:.11))*Math.exp(-t*(pitch===2?70:27));
      }else{
        const hz=(v==="bass"?130.81:261.626)*2**(SEMI[pitch]/12);
        const a=t*hz;
        const wave=v==="bass"?Math.sin(2*Math.PI*a):((a%1)<.38?.64:-.64)*.6+Math.sin(2*Math.PI*a)*.4;
        val+=wave*(v==="bass"?.22:.19)*Math.exp(-t*3);
      }
    }
    d.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,val*fade))*32767),true);
  }
  return bytes;
}
export function scoreURL(score: Score): string {
  const bytes=scoreWav(score);
  const parts:string[]=[];
  for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
  return "data:audio/wav;base64,"+btoa(parts.join(""));
}
