import { MAX_BAG_SIZE, type GameCommand } from "./gameProtocol";
import type { Direction, EquipmentSlot } from "./types";

/**
 * A short text form of a command history, for suspend saves and, later, replay and rescue codes.
 *
 * The text starts with the version of the form ("1:"), then one token per command:
 * a numeric-keypad digit moves (8 north, 3 southeast, ...), "t" and a digit turns, "a" attacks, "w" waits,
 * ">" takes the stairs, "u" and "d" with a slot character use or drop a bag item, and "x" with "w" or "a"
 * takes off the weapon or the armor.
 */

export const COMMAND_CODE_VERSION = 1;
const PREFIX = `${COMMAND_CODE_VERSION}:`;

const DIGITS: Record<Direction, string> = {
  north: "8",
  south: "2",
  west: "4",
  east: "6",
  northwest: "7",
  northeast: "9",
  southwest: "1",
  southeast: "3",
};
const DIRECTIONS = Object.fromEntries(Object.entries(DIGITS).map(([direction, digit]) => [digit, direction as Direction])) as Record<string, Direction>;
const SLOTS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
const EQUIPMENT: Record<EquipmentSlot, string> = { weapon: "w", armor: "a" };

export class CommandCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommandCodeError";
  }
}

/** The token of one command, without the version prefix. */
export function encodeCommand(command: GameCommand): string {
  switch (command.type) {
    case "MovePlayer":
      return DIGITS[command.direction];
    case "Turn":
      return `t${DIGITS[command.direction]}`;
    case "Attack":
      return "a";
    case "Wait":
      return "w";
    case "Descend":
      return ">";
    case "UseItem":
      return `u${slotCharacter(command.slot)}`;
    case "DropItem":
      return `d${slotCharacter(command.slot)}`;
    case "Unequip":
      return `x${EQUIPMENT[command.slot]}`;
  }
}

/** Tokens of several commands, without the version prefix; join them to extend a history. */
export function encodeTokens(commands: GameCommand[]): string {
  return commands.map(encodeCommand).join("");
}

export function encodeCommands(commands: GameCommand[]): string {
  return `${PREFIX}${encodeTokens(commands)}`;
}

export function decodeCommands(text: string): GameCommand[] {
  if (!text.startsWith(PREFIX)) throw new CommandCodeError(`A command history must start with "${PREFIX}".`);
  return decodeTokens(text.slice(PREFIX.length));
}

/** Commands from tokens without the version prefix. */
export function decodeTokens(tokens: string): GameCommand[] {
  const commands: GameCommand[] = [];
  for (let index = 0; index < tokens.length; ) {
    const marker = tokens[index];
    const next = tokens[index + 1];
    if (marker in DIRECTIONS) {
      commands.push({ type: "MovePlayer", direction: DIRECTIONS[marker] });
      index += 1;
    } else if (marker === "a" || marker === "w" || marker === ">") {
      commands.push({ type: marker === "a" ? "Attack" : marker === "w" ? "Wait" : "Descend" });
      index += 1;
    } else if (marker === "t" && next !== undefined && next in DIRECTIONS) {
      commands.push({ type: "Turn", direction: DIRECTIONS[next] });
      index += 2;
    } else if ((marker === "u" || marker === "d") && next !== undefined && slotNumber(next) !== undefined) {
      commands.push({ type: marker === "u" ? "UseItem" : "DropItem", slot: slotNumber(next) as number });
      index += 2;
    } else if (marker === "x" && (next === "w" || next === "a")) {
      commands.push({ type: "Unequip", slot: next === "w" ? "weapon" : "armor" });
      index += 2;
    } else {
      throw new CommandCodeError(`The command history cannot be read at character ${index + 1} ("${tokens.slice(index, index + 2)}").`);
    }
  }
  return commands;
}

function slotCharacter(slot: number): string {
  const character = SLOTS[slot];
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_BAG_SIZE || character === undefined) throw new CommandCodeError(`Bag slot ${slot} cannot be written.`);
  return character;
}

function slotNumber(character: string): number | undefined {
  const slot = SLOTS.indexOf(character);
  return slot >= 0 && slot < MAX_BAG_SIZE ? slot : undefined;
}
