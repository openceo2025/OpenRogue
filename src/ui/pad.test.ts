import {describe,it,expect} from "vitest";
import {focusDistance,PadRepeater,type PadKey} from "./pad";
const keys=(...k:PadKey[])=>new Set(k);
describe("directional focus for keyboard and controller", () => {
  it("moves horizontally within one shop row, even if another name has a closer centre", () => {
    const name = {left:0, top:52, width:360, height:40};
    const price = {left:365, top:52, width:86, height:40};
    const rowAbove = {left:0, top:0, width:445, height:40};
    expect(focusDistance(name,price,"right")).toBeLessThan(focusDistance(name,rowAbove,"right"));
    expect(focusDistance(name,price,"up")).toBe(Infinity);
    expect(focusDistance(name,rowAbove,"up")).toBeLessThan(Infinity);
  });
  it("prefers the same column but can cross to a different row layout", () => {
    const here = {left:20, top:0, width:40, height:40};
    const below = {...here,top:48};
    expect(focusDistance(here,below,"down")).toBeLessThan(focusDistance(here,{...below,left:76},"down"));
    expect(focusDistance(here,{...below,left:76},"down")).toBeLessThan(Infinity);
  });
});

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