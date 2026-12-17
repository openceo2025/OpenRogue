import {describe,it,expect} from "vitest";
import {emptyScore,readScore,resizeScore,scoreWav,starterScore} from "./score";
describe("workshop chip score",()=>{
  it("renders repeatable, audible, bounded PCM with WAV sample counts",()=>{
    const score=starterScore(),audio=scoreWav(score);
    expect(new TextDecoder().decode(audio.slice(0,4))).toBe("RIFF");
    const header=new DataView(audio.buffer as ArrayBuffer);
    expect(header.getUint32(40,true)).toBe(audio.length-44);
    expect(header.getUint32(24,true)).toBe(22050);
    expect(audio.slice(44).some(value=>value!==0)).toBe(true);
    expect(audio).toEqual(scoreWav(readScore(JSON.parse(JSON.stringify(score)))));
    expect(scoreWav(emptyScore()).slice(44).every(v=>v===0)).toBe(true);
  });
  it("retains existing notes when extending a bar and rejects malformed or overlong songs",()=>{
    const score=starterScore(),notes=[...score.tracks.pulse];
    resizeScore(score,4);
    expect(score.tracks.pulse.slice(0,16)).toEqual(notes);
    expect(score.tracks.pulse.slice(16).every(v=>v===null)).toBe(true);
    expect(()=>readScore({...score,bars:5})).toThrow();
    expect(()=>readScore({...score,tracks:{...score.tracks,bass:[999]}})).toThrow();
  });
});