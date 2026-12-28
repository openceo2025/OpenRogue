import { describe, expect, it } from "vitest";
import { CommandCodeError, decodeCommands, decodeTokens, encodeCommands, encodeTokens } from "./commandCode";
import { MAX_BAG_SIZE, type GameCommand } from "./gameProtocol";
import { DIRECTIONS } from "./geometry";

describe("command code", () => {
  it("writes every kind of command and reads it back", () => {
    const commands: GameCommand[] = [
      ...DIRECTIONS.map((direction): GameCommand => ({ type: "MovePlayer", direction })),
      ...DIRECTIONS.map((direction): GameCommand => ({ type: "Turn", direction })),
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
      ...Array.from({ length: MAX_BAG_SIZE }, (_, slot): GameCommand[] => [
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

  it("refuses text it cannot read", () => {
    expect(() => decodeCommands("6t8aw")).toThrow(CommandCodeError);
    expect(() => decodeCommands("2:6")).toThrow(CommandCodeError);
    expect(() => decodeCommands("1:5")).toThrow(/character 1/);
    expect(() => decodeCommands("1:6t")).toThrow(/character 2/);
    expect(() => decodeCommands("1:uZ")).toThrow(CommandCodeError);
    for (const broken of ["m0", "P", "f", "Xw", "mZ0", "D2", "eZ"]) {
      expect(() => decodeTokens(broken)).toThrow(CommandCodeError);
    }
  });
});
