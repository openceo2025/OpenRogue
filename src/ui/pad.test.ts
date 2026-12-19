import {describe,it,expect} from "vitest";
import {PadRepeater,type PadKey} from "./pad";
const keys=(...k:PadKey[])=>new Set(k);
describe("standard controller edges",()=>{
  it("repeats only directions; holding A never repaints or confirms twice",()=>{
    const pad=new PadRepeater();
    expect(pad.poll(keys(),0)).toEqual([]);
    expect(pad.poll(keys("a","right"),1)).toEqual(["a","right"]);
    expect(pad.poll(keys("a","right"),200)).toEqual([]);
    expect(pad.poll(keys("a","right"),320)).toEqual(["right"]);
    expect(pad.poll(keys("a","right"),430)).toEqual(["right"]);
    pad.poll(keys(),450);
    expect(pad.poll(keys("a"),470)).toEqual(["a"]);
  });
  it("requires release after focus loss or reconnect so a stale press can't apply an edit",()=>{
    const pad=new PadRepeater();
    expect(pad.poll(keys("a"),0)).toEqual([]);
    expect(pad.poll(keys("a"),44)).toEqual([]);
    pad.poll(keys(),60);
    expect(pad.poll(keys("a"),81)).toEqual(["a"]);
    pad.reset();
    expect(pad.poll(keys("a"),200)).toEqual([]);
    pad.poll(keys(),250);
    expect(pad.poll(keys("b"),286)).toEqual(["b"]);
  });
});