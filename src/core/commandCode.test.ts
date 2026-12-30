import { describe, expect, it } from "vitest";
import { CommandCodeError, decodeCommands, decodeTokens, encodeCommands, encodeTokens } from "./commandCode";
import { MAX_BAG_SIZE, type GameCommand } from "./gameProtocol";
import { DIRECTIONS } from "./geometry";

describe("command code", () => {
  it("writes every kind of command and reads it back", () => {
    const commands: GameCommand[] = [
      ...DIRECTIONS.map((direction): GameCommand => ({ type: "MovePlayer", direction })),
      ...DIRECTIONS.map((direction): GameCommand => ({ type: "Turn", direction })),
      { type:"ChooseHero", no:1 }, {type:"ChooseHero", no:255},
      { type:"Visit", index:3, action:"sell", slot:39 },
      { type:"Visit", index:1, action:"appraise", slot:38 },
      { type:"IdentifyItem", tool:"floor", target:39 },
      { type:"UseStored", container:"floor", index:7 },
      { type:"UseStored", container:39, index:0, target:"floor" },
      { type:"UseStored", container:2, index:6, target:"weapon", material:0 },
      { type:"Visit", index:0, action:"credit", slot:0 },
      { type:"OpenCache" }, { type:"Imitate" }, { type:"Revert" },
      { type: "Attack" },
      { type: "Wait" },
      { type: "Descend" },
      ...Array.from({ length: MAX_BAG_SIZE }, (_, slot): GameCommand => ({ type: "UseItem", slot })),
      ...Array.from({ length: MAX_BAG_SIZE }, (_, slot): GameCommand => ({ type: "DropItem", slot })),
      { type: "Unequip", slot: "weapon" },
      { type: "Unequip", slot: "armor" },
      { type: "DropEquipment", slot: "armor" },
      { type: "SortBag" },
      { type: "PickUp" },
      { type: "UseFloor" },
      { type: "ThrowFloor" },
      { type: "ImproveItem", tool: "floor", target: "weapon" },
      { type: "StoreItem", container: "floor", source: "armor" },
      { type: "TakeItem", container: "floor", index: 7 },
      ...Array.from({ length: MAX_BAG_SIZE }, (_, slot): GameCommand[] => [
        { type: "SelectAmmo", slot }, { type: "ImproveItem", tool: slot, target: "floor" },
        { type: "StoreItem", container: slot, source: "floor" }, { type: "TakeItem", container: slot, index: 0 },
        { type: "FuseItems", tool: slot, target: "armor", material: slot },
        { type: "Throw", slot }, { type: "PickUp", to: slot }, { type: "ExchangeFloor", slot },
        { type: "MoveItem", from: slot, to: MAX_BAG_SIZE - 1 - slot }, { type: "Unequip", slot: "weapon", to: slot },
      ]).flat(),
    ];

    const text = encodeCommands(commands);

    expect(text.startsWith("1:")).toBe(true);
    expect(decodeCommands(text)).toEqual(commands);
    expect(decodeTokens(encodeTokens(commands.slice(0, 5)) + encodeTokens(commands.slice(5)))).toEqual(commands);
  });

  it("keeps a typical history short", () => {
    const walk: GameCommand[] = [{ type: "MovePlayer", direction: "east" }, { type: "Turn", direction: "north" }, { type: "Attack" }, { type: "Wait" }];
    expect(encodeCommands(walk)).toBe("1:6t8aw");
  });

  it("limits storage positions independently of the bag size", () => {
    expect(() => encodeTokens([{ type: "TakeItem", container: 19, index: 8 }])).toThrow(CommandCodeError);
    expect(() => decodeTokens("r.8")).toThrow(CommandCodeError);
    expect(() => decodeTokens("r0a")).toThrow(CommandCodeError);
  });

  it("refuses text it cannot read", () => {
    expect(() => decodeCommands("6t8aw")).toThrow(CommandCodeError);
    expect(() => decodeCommands("2:6")).toThrow(CommandCodeError);
    expect(() => decodeCommands("1:5")).toThrow(/character 1/);
    expect(() => decodeCommands("1:6t")).toThrow(/character 2/);
    expect(() => decodeCommands("1:uZ")).toThrow(CommandCodeError);
    for (const broken of ["m0", "P", "f", "Xw", "mZ0", "D2", "eZ", "g.+", "g**a", "r..", "q+", "i++", "b+"]) {
      expect(() => decodeTokens(broken)).toThrow(CommandCodeError);
    }
  });
});
