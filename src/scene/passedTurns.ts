import type { GameEvent } from "../core/gameProtocol";

/** The first turn plays normally. Group long waits so the presentation ends within 1.5s.
 * Commands and their results are never modified or delayed by this presentation. */
export function splitPassedTurns(events: GameEvent[]) {
  const first = events.findIndex(event => event.type === "TurnPassed");
  if (first === -1) return { opening: events, beats: [] };
  const tail = events.slice(first);
  const turns = tail.filter(event => event.type === "TurnPassed").length;
  const count = Math.min(7, turns);
  const beats = Array.from({ length: count }, (_, i) => ({ delay: 420 + i * 150, events: [] as GameEvent[] }));
  let turn = -1;
  for (const event of tail) {
    if (event.type === "TurnPassed") turn++;
    beats[Math.floor(turn * count / turns)].events.push(event);
  }
  return { opening: events.slice(0, first), beats };
}
