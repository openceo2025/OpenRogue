import { exitIds, isHazard } from "../core/terrain";
import type { GameSnapshot, Position } from "../core/types";

/** Both minimaps and the large travel chart fit the same explored cells, without stretching the grid. */
export function chartFrame(snapshot: GameSnapshot, width: number, height: number, cursor = snapshot.player.position) {
  // Fit the explored area, not the entire unknown floor. Keep some breathing room for the cursor.
  let minX = cursor.x;
  let maxX = cursor.x;
  let minY = cursor.y;
  let maxY = cursor.y;
  snapshot.explored.forEach((row, y) => {
    const first = row.indexOf("1");
    if (first === -1) return;
    minX = Math.min(minX, first);
    maxX = Math.max(maxX, row.lastIndexOf("1"));
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  });
  const fit = Math.min(width / Math.max(18, maxX - minX + 3), height / Math.max(12, maxY - minY + 3));
  const cell = fit >= 1 ? Math.floor(fit) : fit;
  const left = Math.floor((width - (minX + maxX + 1) * cell) / 2);
  const top = Math.floor((height - (minY + maxY + 1) * cell) / 2);
  return { cell, left, top };
}

export function chartPoint(snapshot: GameSnapshot, canvas: HTMLCanvasElement, clientX: number, clientY: number, cursor: Position): Position | undefined {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return undefined;
  const { cell, left, top } = chartFrame(snapshot, canvas.width, canvas.height, cursor);
  const x = Math.floor(((clientX - rect.left) / rect.width * canvas.width - left) / cell);
  const y = Math.floor(((clientY - rect.top) / rect.height * canvas.height - top) / cell);
  return x >= 0 && y >= 0 && x < snapshot.map.width && y < snapshot.map.height ? { x, y } : undefined;
}

export function drawChart(
  canvas: HTMLCanvasElement,
  snapshot: GameSnapshot,
  goalTileId: string,
  cursor?: Position,
  path?: Position[],
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { map } = snapshot;
  const { cell, left, top } = chartFrame(snapshot, canvas.width, canvas.height, cursor);
  const exits = exitIds(snapshot, goalTileId);
  const dangers = new Set(snapshot.tiles.filter(t => isHazard(t.terrain) || t.terrain === "pit").map(t => t.id));
  const walls = new Set(snapshot.tiles.filter((tile) => tile.blocks).map((tile) => tile.id));
  const pixel = Math.max(1, Math.round(cell / 6));
  // One raw canvas pixel can disappear under nearest-neighbour downscaling on narrow phones.
  const grid = cursor ? Math.max(1, Math.ceil(canvas.width / (canvas.clientWidth || canvas.width))) : 0;
  const square = (x: number, y: number, color: string, padding = 0) => {
    ctx.fillStyle = color;
    ctx.fillRect(left + x * cell + padding, top + y * cell + padding, cell - 2 * padding, cell - 2 * padding);
  };
  ctx.fillStyle = "#091018";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (snapshot.explored[y][x] !== "1") continue;
      const id = map.cells[y][x];
      const visible = snapshot.visible[y][x] === "1";
      const floor = visible ? "#a3b9ca" : "#4e687d";
      const blocked = walls.has(id);
      square(x, y, blocked ? (visible ? "#344764" : "#203144") : floor);
      if (grid && cell > grid * 5 && !blocked) {
        ctx.fillStyle = "#11273822";
        ctx.fillRect(left + x * cell, top + y * cell, grid, cell);
        ctx.fillRect(left + x * cell, top + y * cell, cell, grid);
      }
      if (dangers.has(id)) square(x, y, "#cb6054");
      else if (exits.has(id)) {
        square(x, y, "#48311a", -pixel);
        square(x, y, "#ffcc68");
      }
    }
  }
  for (const entity of snapshot.entities) {
    const { x, y } = entity.position;
    if (entity.kind === "enemy" && (snapshot.visible[y]?.[x] === "1" || snapshot.journey?.senseUntil)) {
      square(x, y, "#691a36", -pixel);
      square(x, y, "#ff6774");
    } else if (entity.item?.group && snapshot.journey?.magicUntil && ["scroll","staff","accessory","treasure"].includes(entity.item.group)) {
      square(x,y,"#392557",-pixel);
      square(x,y,"#e697ff");
    } else if (entity.item?.category==="food" && snapshot.journey?.foodUntil) {
      square(x,y,"#513e18",-pixel);
      square(x,y,"#ffff81");
    } else if (entity.kind === "item" && snapshot.explored[y]?.[x] === "1") {
      square(x, y, "#105060");
      square(x, y, "#58f3f2", cell >= 5 ? pixel : 0);
    }
  }
  const area = snapshot.journey;
  if (area) {
    for (const door of [...(area.shop?.doors ?? [area.shop?.door]),area.vault?.opened?undefined:area.vault?.door]) {
      if(!door || snapshot.explored[door.y]?.[door.x]!=="1") continue;
      square(door.x,door.y,"#291923",-pixel);
      square(door.x,door.y,door===area.vault?.door?"#ebb3ff":"#ffb947");
    }
    for (const {x,y} of area.people) {
      if (snapshot.visible[y]?.[x] !== "1") continue;
      square(x,y,"#154737",-pixel);
      square(x,y,"#64ecad");
    }
    for (const trap of area.traps) {
      if (snapshot.explored[trap.y]?.[trap.x] === "1") square(trap.x,trap.y,trap.ally?"#146b70":"#d25c31");
    }
    if (area.cache && !area.opened && snapshot.explored[area.cache.y]?.[area.cache.x]==="1") {
      square(area.cache.x,area.cache.y,"#703b15",-pixel);
      square(area.cache.x,area.cache.y,"#f6a354");
    }
  }
  if (path?.length) {
    ctx.beginPath();
    for (const { x, y } of [snapshot.player.position, ...path]) {
      ctx.lineTo(left + (x + 0.5) * cell, top + (y + 0.5) * cell);
    }
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#3d3119";
    ctx.lineWidth = pixel * 3;
    ctx.stroke();
    ctx.strokeStyle = "#ffdb80";
    ctx.lineWidth = pixel * 1.8;
    ctx.stroke();
  }
  const { x, y } = snapshot.player.position;
  square(x, y, "#091425", -pixel);
  square(x, y, "#fffcef");
  if (cursor) {
    const size = cell + 2 * pixel;
    for (const [color, weight] of [["#121221", 3.5], [path ? "#ffdb80" : "#ff8176", 1.5]] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = weight * pixel;
      ctx.strokeRect(left + cursor.x * cell - pixel, top + cursor.y * cell - pixel, size, size);
    }
  }
}
