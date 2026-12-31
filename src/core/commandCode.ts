import { NAME_LIMIT, validNickname, MAX_SESSION_COMMANDS, HAND_COMMANDS, VISITS, MAX_BAG_SIZE, MAX_STORAGE, type GameCommand } from "./gameProtocol";
import type { Direction, EquipmentSlot, ItemLocation, LooseItem } from "./types";

/**
 * A short text form of a command history, for suspend saves and, later, replay and rescue codes.
 *
 * The text starts with the version of the form ("1:"), then one token per command:
 * a numeric-keypad digit moves (8 north, 3 southeast, ...), "t" and a digit turns, "a" attacks, "w" waits,
 * ">" takes the stairs, "u" and "d" with a slot character use or drop a bag item, and "x" with "w" or "a"
 * takes off the weapon or the armor. N uses a length-prefixed name. All other markers have a fixed length. In particular
 * picking a destination uses a separate marker so old histories remain unambiguous.
 */

export const COMMAND_CODE_VERSION = 1;
export const MAX_TOKEN_LENGTH = 4 + NAME_LIMIT;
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
    case "Lift":
    case "SetDown":
    case "BagHand":
    case "ThrowHand":
    case "HarvestTrap":
    case "BuyHand":
    case "ReturnHand":
    case "ReturnGoods":
    case "OpenDoor":
    case "FootMode":
      return "Z"+slotCharacter(HAND_COMMANDS.indexOf(command.type),HAND_COMMANDS.length);
    case "ChooseHero":
      if (!Number.isInteger(command.no) || command.no < 1 || command.no > 255) throw new CommandCodeError("Unknown hero.");
      return "H" + command.no.toString(16).padStart(2, "0");
    case "Reply":
      return "Y" + slotCharacter(command.index, 8) + slotCharacter(command.line - 1, 32) + slotCharacter(command.answer, 4);
    case "Visit":
      return "V" + slotCharacter(command.index, 8) + slotCharacter(VISITS.indexOf(command.action), VISITS.length) + slotCharacter(command.slot);
    case "Imitate": return "I";
    case "Revert": return "R";
    case "OpenCache":
      return "C";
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
    case "NameItem":
      if (!validNickname(command.name)) throw new CommandCodeError("Invalid nickname.");
      return "N" + locationCode(command.source) + (command.index === undefined ? "." : slotCharacter(command.index,MAX_STORAGE))
        + slotCharacter(command.name.length, NAME_LIMIT+1) + command.name;
    case "SelectAmmo":
      return `q${slotCharacter(command.slot)}`;
    case "IdentifyItem":
      return "j" + locationCode(command.tool) + locationCode(command.target);
    case "UseStored": {
      const {target,material,container,index}=command;
      if(material!==undefined && target===undefined)throw new CommandCodeError("A material needs a target.");
      return (material!==undefined?"G":target!==undefined?"T":"S") + locationCode(container)+slotCharacter(index,MAX_STORAGE)
        + (target!==undefined ? locationCode(target):"")+(material!==undefined ? locationCode(material):"");
    }
    case "ImproveItem":
      return `i${locationCode(command.tool)}${locationCode(command.target)}`;
    case "FuseItems":
      return `g${locationCode(command.tool)}${locationCode(command.target)}${locationCode(command.material)}`;
    case "StoreItem":
      return `b${locationCode(command.container)}${locationCode(command.source)}`;
    case "TakeItem":
      return `r${locationCode(command.container)}${slotCharacter(command.index, MAX_STORAGE)}`;
    case "DropItem":
      return `d${slotCharacter(command.slot)}`;
    case "Throw":
      return `f${slotCharacter(command.slot)}`;
    case "ThrowFloor":
      return "F";
    case "UseFloor":
      return "U";
    case "PickUp":
      return command.to === undefined ? "p" : `P${slotCharacter(command.to)}`;
    case "ExchangeFloor":
      return `e${slotCharacter(command.slot)}`;
    case "MoveItem":
      return `m${slotCharacter(command.from)}${slotCharacter(command.to)}`;
    case "SortBag":
      return "s";
    case "DropEquipment":
      return `D${EQUIPMENT[command.slot]}`;
    case "Unequip":
      return command.to === undefined ? `x${EQUIPMENT[command.slot]}` : `X${EQUIPMENT[command.slot]}${slotCharacter(command.to)}`;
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
    if (commands.length >= MAX_SESSION_COMMANDS) throw new CommandCodeError("Too many commands.");
    const marker = tokens[index];
    const next = tokens[index + 1];
    if (marker === "H" && /^[0-9a-f]{2}$/.test(tokens.slice(index+1, index+3)) && tokens.slice(index+1,index+3) !== "00") {
      commands.push({type:"ChooseHero", no:parseInt(tokens.slice(index+1,index+3), 16)});
      index += 3;
    } else if (marker === "N") {
      const length = readSlot(tokens,index+3,NAME_LIMIT+1);
      const name = tokens.slice(index+4,index+4+length);
      if (name.length !== length || !validNickname(name)) throw new CommandCodeError("Invalid nickname.");
      commands.push({type:"NameItem", source:readLoose(tokens,index+1),
        ...(tokens[index+2] !== "." && {index:readSlot(tokens,index+2,MAX_STORAGE)}), name});
      index += length + 4;
    } else if (marker === "Z") {
      commands.push({type:HAND_COMMANDS[readSlot(tokens,index+1,HAND_COMMANDS.length)]});
      index+=2;
    } else if (marker === "Y") {
      commands.push({type: "Reply", index:readSlot(tokens,index+1,8), line: 1+readSlot(tokens,index+2,32), answer: readSlot(tokens,index+3,4)});
      index += 4;
    } else if (marker === "V") {
      commands.push({type:"Visit", index:readSlot(tokens,index+1,8), action:VISITS[readSlot(tokens,index+2,VISITS.length)], slot:readSlot(tokens,index+3)});
      index += 4;
    } else if (marker === "I" || marker === "R") {
      commands.push({type:marker==="I"?"Imitate":"Revert"});
      index++;
    } else if (marker === "C") {
      commands.push({type:"OpenCache"});
      index += 1;
    } else if (marker in DIRECTIONS) {
      commands.push({ type: "MovePlayer", direction: DIRECTIONS[marker] });
      index += 1;
    } else if (marker === "a" || marker === "w" || marker === ">") {
      commands.push({ type: marker === "a" ? "Attack" : marker === "w" ? "Wait" : "Descend" });
      index += 1;
    } else if (marker === "t" && next !== undefined && next in DIRECTIONS) {
      commands.push({ type: "Turn", direction: DIRECTIONS[next] });
      index += 2;
    } else if (marker === "p" || marker === "s" || marker === "F" || marker === "U") {
      commands.push({ type: ({ p: "PickUp", s: "SortBag", F: "ThrowFloor", U: "UseFloor" } as const)[marker] });
      index++;
    } else if (marker === "u" || marker === "d" || marker === "e" || marker === "f" || marker === "q") {
      commands.push({ type: ({ u: "UseItem", d: "DropItem", e: "ExchangeFloor", f: "Throw", q: "SelectAmmo" } as const)[marker], slot: readSlot(tokens, index + 1) });
      index += 2;
    } else if (marker==="j"){
      commands.push({type:"IdentifyItem",tool:readLoose(tokens,index+1),target:readLocation(tokens,index+2)});
      index+=3;
    } else if(marker==="S"||marker==="T"||marker==="G"){
      commands.push({type:"UseStored",container:readLoose(tokens,index+1),index:readSlot(tokens,index+2,MAX_STORAGE),
        ...(marker!=="S" && {target:readLocation(tokens,index+3)}),...(marker==="G" && {material:readLocation(tokens,index+4)})});
      index+=marker==="G"?5:marker==="T"?4:3;
    } else if (marker === "i" || marker === "g" || marker === "b" || marker === "r") {
      const tool = readLoose(tokens, index + 1);
      if (marker === "r") commands.push({ type: "TakeItem", container: tool, index: readSlot(tokens, index + 2, MAX_STORAGE) });
      else {
        const target = readLocation(tokens, index + 2);
        if (marker === "i") commands.push({ type: "ImproveItem", tool, target });
        if (marker === "g") commands.push({ type: "FuseItems", tool, target, material: readLocation(tokens, index + 3) });
        if (marker === "b") commands.push({ type: "StoreItem", container: tool, source: target });
      }
      index += marker === "g" ? 4 : 3;
    } else if (marker === "P") {
      commands.push({ type: "PickUp", to: readSlot(tokens, index + 1) });
      index += 2;
    } else if (marker === "m") {
      commands.push({ type: "MoveItem", from: readSlot(tokens, index + 1), to: readSlot(tokens, index + 2) });
      index += 3;
    } else if ((marker === "x" || marker === "X" || marker === "D") && (next === "w" || next === "a")) {
      const slot = next === "w" ? "weapon" : "armor";
      if (marker === "D") commands.push({ type: "DropEquipment", slot });
      else commands.push({ type: "Unequip", slot, ...(marker === "X" && { to: readSlot(tokens, index + 2) }) });
      index += marker === "X" ? 3 : 2;
    } else {
      throw new CommandCodeError(`The command history cannot be read at character ${index + 1} ("${tokens.slice(index, index + 2)}").`);
    }
  }
  return commands;
}

// Punctuation is outside the slot alphabet, even if the bag limit increases.
function locationCode(location: ItemLocation): string {
  return typeof location === "number" ? slotCharacter(location) : { floor: ".", weapon: "+", armor: "*" }[location];
}

function readLoose(tokens: string, index: number): LooseItem {
  return tokens[index] === "." ? "floor" : readSlot(tokens, index);
}

function readLocation(tokens: string, index: number): ItemLocation {
  return tokens[index] === "+" ? "weapon" : tokens[index] === "*" ? "armor" : readLoose(tokens, index);
}

function slotCharacter(slot: number, limit = MAX_BAG_SIZE): string {
  const character = SLOTS[slot];
  if (!Number.isInteger(slot) || slot < 0 || slot >= limit || character === undefined) throw new CommandCodeError(`Bag slot ${slot} cannot be written.`);
  return character;
}

function readSlot(tokens: string, index: number, limit = MAX_BAG_SIZE): number {
  const slot = index < tokens.length ? SLOTS.indexOf(tokens[index]) : -1;
  if (slot < 0 || slot >= limit) throw new CommandCodeError(`Invalid bag slot at character ${index + 1}.`);
  return slot;
}
