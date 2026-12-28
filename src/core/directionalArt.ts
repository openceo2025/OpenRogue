import type { Direction } from "./types";

/** The front view comes first, so flat previews and older single-strip drawings agree. */
export const ART_FACINGS: readonly Direction[] = [
  "south", "southwest", "west", "northwest", "north", "northeast", "east", "southeast",
];
export const FACING_LABELS = ["南", "南西", "西", "北西", "北", "北東", "東", "南東"];

interface Strip {
  directions?: 8;
  frames: unknown[];
}

export function framesPerFacing(art: Strip): number {
  return art.frames.length / (art.directions ?? 1);
}

export function facingStart(art: Strip, direction: Direction): number {
  return art.directions ? ART_FACINGS.indexOf(direction) * framesPerFacing(art) : 0;
}

export function frameLabel(art: Strip, index: number): string {
  const length = framesPerFacing(art);
  const label = art.directions ? FACING_LABELS[Math.floor(index / length)] + " " : "";
  return `${label}${index % length + 1} / ${length}`;
}
