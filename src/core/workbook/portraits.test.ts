import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadGameContent } from "../content";
import { contentHash } from "../gameSerialization";
import { ATLAS_CELL, PICTURE_PREFIX, validPicture } from "../portraits";
import { commitRecord, copyTargets, entityCells, exportProject, startProject, StudioIssue, trialContent, type Project } from "../studio";
import { writeFods } from "./fods";

const defaults = {text: readFileSync("public/content/default/default.fods","utf8"), source:"default.fods",baseUrl:"content/default/"};
const calc = readFileSync("src/core/workbook/fixtures/portraits-calc.fods","utf8");
const tiny = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";
const load = (rows:string[][])=>loadGameContent(defaults,{text:writeFods({sheets:[{name:"portraits",rows}]}),source:"test.fods",baseUrl:"/"});
let base:Project;
beforeAll(()=>{base=startProject({defaults});});

describe("full-size workbook illustrations",()=>{
  it("maps every built-in record exactly once without changing replay identity",()=>{
    const pack=base.content.catalog.pack;
    const pictures=pack.portraits!;
    expect(Object.keys(pictures).sort()).toEqual(pack.entities.map(e=>e.id).sort());
    expect(new Set(Object.values(pictures).map(p=>p.image)).size).toBe(765);
    expect(Object.values(pictures).every(p=>ATLAS_CELL.test(p.image))).toBe(true);
    expect(pictures["player-199"].image).toBe("player-13:05");
    expect(pictures["enemy-002"].image).toBe("enemy-16:15");
    expect(pictures["item-255"].image).toBe("item-16:15");
    expect(contentHash(pack)).toBe(contentHash({...pack,portraits:undefined}));
  });

  it("accepts the Calc-saved fixture, reordered columns and a portable picture-only edit",()=>{
    const initial = startProject({defaults},calc);
    expect(initial.content.report.overrides).toEqual(["enemy-001-portrait","item-024-portrait","player-009-portrait"]);
    expect(initial.content.catalog.pack.portraits?.["item-024"]).toEqual({image:tiny,fallback:"item-02:08"});
    const id="enemy-001";
    const change={kind:"enemy" as const,number:1,cells:entityCells(initial.content.catalog.entities.get(id)!)};
    const project=commitRecord(initial,{...change,picture:tiny});
    expect(copyTargets(project,"enemy").some(e=>e.id===id)).toBe(false);
    const out=startProject({defaults},exportProject(project));
    expect(out.content.catalog.pack.portraits?.[id]).toEqual({image:tiny,fallback:"enemy-01:01"});
    expect(out.content.report.overrides).not.toContain(id);
    expect(contentHash(out.content.catalog.pack)).toBe(contentHash(base.content.catalog.pack));
    const trial=trialContent(out,{enemy:id,item:"item-001",player:"player-001",seed:7});
    expect(trial.catalog.pack.portraits?.[id].image).toBe(tiny);
    const reset=commitRecord(out,{...change,picture:null});
    expect(reset.content.catalog.pack.portraits?.[id]).toEqual(base.content.catalog.pack.portraits?.[id]);
    expect(reset.content.report.overrides).toEqual(["item-024-portrait","player-009-portrait"]);
    expect(()=>commitRecord(out,{...change,picture:"file:///x.png"})).toThrow(StudioIssue);
  });

  it("allows portrait overrides on an old workbook with no portraits sheet and preserves later gameplay edits",()=>{
    const kind="item",number=24;
    const cells=entityCells(base.content.catalog.entities.get("item-024")!);
    const picture=commitRecord(base,{kind,number,cells,picture:"item-03:08"});
    const next=commitRecord(picture,{kind,number,cells:{...cells,name:"星の紙片"}});
    const again=startProject({defaults},exportProject(next));
    expect(again.content.report.overrides).toEqual(["item-024","item-024-portrait"]);
    expect(again.content.catalog.pack.portraits?.["item-024"].image).toBe("item-03:08");
    expect(again.content.catalog.entities.get("item-024")?.name).toBe("星の紙片");
  });

  it("reports an unsafe picture at its cell without disabling other slots or artwork",()=>{
    const {catalog,report}=load([["image","slot"],["../a.png","player-001"],["enemy-02:03","enemy-115"],["item-01:00","item-101"],
      ["player-01:16","player-256"],["player-12:16","enemy-115"]]);
    expect(report.fallbacks.map(x=>x.id)).toEqual(["item-101-portrait","player-001-portrait"]);
    expect(report.fallbacks[1].issues[0]).toMatchObject({workbook:"test.fods",sheet:"portraits",cell:"A2"});
    expect(report.warnings.map(x=>x.cell)).toEqual(["B5","B6"]);
    expect(report.overrides).toEqual(["enemy-115-portrait"]);
    expect(catalog.pack.portraits?.["player-001"]).toEqual(base.content.catalog.pack.portraits?.["player-001"]);
    expect(catalog.pack.portraits?.["enemy-115"].image).toBe("enemy-02:03");
    const broken=load([["image","image"],["item-01:01","item-01:02"]]);
    expect(broken.report.warnings.length).toBeGreaterThan(0);
    expect(broken.catalog.pack.portraits).toEqual(base.content.catalog.pack.portraits);
  });

  it("accepts only small static raster data and atlas coordinates",()=>{
    const large=Buffer.from(tiny.slice(PICTURE_PREFIX.length),"base64");
    large.writeUInt16LE(768,26);
    for(const bad of ["item-01:17","enemy-00:01","item-01:01#","https://example.org/x.webp","data:image/svg+xml;base64,QQ==",
        PICTURE_PREFIX+"A".repeat(32000),tiny.slice(0,-4),PICTURE_PREFIX+large.toString("base64"),tiny+'"']) {
      expect(validPicture(bad)).toBe(false);
    }
    expect(validPicture(tiny)).toBe(true);
  });
});
