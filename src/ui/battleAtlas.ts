import { attackCells, CLOCKWISE, PATTERNS, type Pattern } from "../core/armory";
import { EDGES, ELEMENTS, ELEMENT_KEYS, factor, matchup, type Element as Aspect } from "../core/elements";
import { keysOf } from "../core/adventure";
import "./battleAtlas.css";

const gems: Record<Aspect, [number, number, string]> = {
  fire: [160, 102, "#ff896b"],
  grass: [210, 189, "#a2df7a"],
  water: [110, 189, "#72c4ff"],
  ice: [160, 30, "#acf1ff"],
  storm: [273, 95, "#ffdb74"],
  shadow: [273, 225, "#d5a3fa"],
  wind: [160, 290, "#75e2d4"],
  earth: [47, 225, "#eda46e"],
  holy: [47, 95, "#fff2c7"],
};
const menu = (k: Aspect) => {
  const [x, y, color] = gems[k];
  return `<button type="button" data-gem="${k}" style="--gem:${color};top:${y / 3.2}%;left:${x / 3.2}%"
    aria-pressed="false" aria-label="${ELEMENTS[k]}属性">${ELEMENTS[k]}</button>`;
};
function connection(a: Aspect, b: Aspect, kind: "two" | "four" | "dim") {
  const [x, y] = gems[a],
    [xx, yy] = gems[b];
  const l = Math.hypot(xx - x, yy - y),
    ux = (xx - x) / l,
    uy = (yy - y) / l;
  // Bow the decisive ray around the inner three sigils when it crosses another stone.
  const bends = [0, 30, -30, 56, -56, 85, -85];
  const bend =
    bends.find((v) =>
      ELEMENT_KEYS.every((k) => {
        if (k === a || k === b) return true;
        const [cx, cy] = gems[k];
        return Array.from({ length: 19 }, (_, i) => (i + 1) / 20).every(
          (t) =>
            Math.hypot(x + (xx - x) * t - 2 * v * uy * t * (1 - t) - cx, y + (yy - y) * t + 2 * v * ux * t * (1 - t) - cy) >
            28,
        );
      }),
    ) ?? 0;
  const mx = (x + xx) / 2 - uy * bend,
    my = (y + yy) / 2 + ux * bend;
  function end(px: number, py: number, r: number) {
    const d = Math.hypot(mx - px, my - py);
    return px + ((mx - px) * r) / d + " " + (py + ((my - py) * r) / d);
  }
  return `<path d="M${end(x, y, 24)} Q${mx} ${my} ${end(xx, yy, 26)}" stroke="var(--${kind})"
    fill="none" stroke-width="${kind === "dim" ? 1.7 : 3.5}" marker-end="url(#or-${kind})"/>`;
}

const facings = ["上", "右上", "右", "右下", "下", "左下", "左", "左上"];
export function shapePreview(pattern: Pattern, turn = 0) {
  const cells = attackCells({ x: 2, y: 2 }, CLOCKWISE[turn], pattern, () => true);
  return `<span class="area-diagram" aria-label="${facings[turn]}向き・${PATTERNS[pattern]}" role="img">${Array.from(
    { length: 25 },
    (_, n) =>
      n === 12
        ? `<i class="origin" style="transform:rotate(${turn * 45}deg)">▲</i>`
        : cells.some(({ at }) => at.x + 5 * at.y === n)
          ? '<i class="struck"></i>'
          : "<i></i>",
  ).join("")}</span>`;
}

function previews(turn: number) {
  return keysOf(PATTERNS)
    .map((k) => `<div>${shapePreview(k, turn)}<span>${PATTERNS[k]}</span></div>`)
    .join("");
}

export function battleAtlas() {
  return `<section class="battle-atlas" aria-label="属性と攻撃範囲" hidden>
   <div class="atlas-columns">
     <div>
       <h3>九つの属性</h3>
       <div class="atlas-key"><span>青矢印　2倍</span><span>金矢印　4倍</span></div>
       <div class="element-dial">
         <svg viewBox="0 0 320 320" aria-hidden="true">
           <defs>${["dim", "two", "four"].map((k) => `<marker id="or-${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="${k === "dim" ? 5 : 3.5}" markerHeight="${k === "dim" ? 5 : 3.5}" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 L2 4 Z" fill="var(--${k})"/></marker>`).join("")}</defs>
           <circle cx="160" cy="160" r="105" fill="none" stroke="#3e5770" stroke-dasharray="1 5" stroke-width="3"/>
           <circle cx="160" cy="160" r="81" fill="#12283a" stroke="#28465d"/>
           ${ELEMENT_KEYS.map((k) => connection(k, EDGES[k].double, ["fire", "water", "grass"].includes(k) ? "two" : "dim")).join("")}
           <g data-links></g>
         </svg>${ELEMENT_KEYS.map(menu).join("")}
       </div>
       <div class="atlas-insight" aria-live="polite"></div>
     </div>
     <div>
       <h3>相性表 <small>縦に攻撃側、横に防御側</small></h3>
       <table aria-label="攻撃属性ごとの倍率">
         <thead><tr><th>×</th>${ELEMENT_KEYS.map((k) => `<th scope="col">${ELEMENTS[k]}</th>`).join("")}</tr></thead>
         <tbody>${ELEMENT_KEYS.map(
           (a) =>
             `<tr data-attacker="${a}"><th scope="row">${ELEMENTS[a]}</th>${ELEMENT_KEYS.map((b) => {
               const f = matchup(a, b);
               return `<td data-factor="${f}"><button type="button" data-from="${a}" data-to="${b}" tabindex="-1"
             aria-label="${ELEMENTS[a]}から${ELEMENTS[b]}へ${factor(f)}倍">${f === 1 ? "·" : factor(f)}</button></td>`;
             }).join("")}</tr>`,
         ).join("")}</tbody>
       </table>
       <div class="atlas-pair" aria-live="polite"></div>
       <p>表をタップして両方向を比較できます。「·」と無属性は等倍。同属性は半減。攻撃は武器と敵、防御は敵と盾を比べます。</p>
       <h3 class="atlas-heading">武器の間合い <span>
        <button type="button" data-rotate="-1" aria-label="左へ45度回転">↶</button>
        <output>上</output>
        <button type="button" data-rotate="1" aria-label="右へ45度回転">↷</button>
       </span></h3>
       <div class="weapon-fan">${previews(0)}</div>
       <p>向きに合わせて45度ずつ回転。槍は手前の敵を貫き、2マス先まで届きます。壁や閉じた角では止まります。</p>
     </div>
   </div>
  </section>`;
}

export function bindAtlas(root: HTMLElement) {
  const panel = root.querySelector<HTMLElement>(".battle-atlas")!;
  const toggle = root.querySelector<HTMLButtonElement>("[data-atlas]")!;
  const cells = Array.from(panel.querySelectorAll<HTMLButtonElement>("button[data-from]"));
  function choose(k: Aspect, defender: Aspect = EDGES[k].quad) {
    const { quad, double, why, decisive } = EDGES[k];
    const threat = (f: number) => ELEMENTS[ELEMENT_KEYS.find((e) => k !== e && matchup(k, e) === f)!];
    panel
      .querySelectorAll("[data-gem]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-gem") === k)));
    for (const b of cells) {
      const selected = b.dataset.from === k && b.dataset.to === defender;
      b.tabIndex = selected ? 0 : -1;
      b.setAttribute("aria-pressed", String(selected));
    }
    const pair = (a: Aspect, b: Aspect) => `<span>${ELEMENTS[a]} → ${ELEMENTS[b]}　<b>${factor(matchup(a, b))}倍</b></span>`;
    panel.querySelector(".atlas-pair")!.innerHTML = pair(k, defender) + pair(defender, k);
    panel
      .querySelectorAll<HTMLElement>("[data-attacker]")
      .forEach((row) => row.classList.toggle("chosen", row.dataset.attacker === k));
    panel.querySelector("[data-links]")!.innerHTML = connection(k, double, "two") + connection(k, quad, "four");
    panel.querySelector(".atlas-insight")!.innerHTML = `<strong>${ELEMENTS[k]}で攻撃</strong>
      <div><b>×4　${ELEMENTS[quad]}</b> ${decisive}</div><div><b>×2　${ELEMENTS[double]}</b> ${why}</div>
      <small>苦手　${threat(0.25)}には¼倍、${threat(0.5)}と同属性は½倍</small>`;
  }
  toggle.onclick = () => {
    const show = panel.hidden;
    panel.hidden = !show;
    root.classList.toggle("show-atlas", show);
    toggle.setAttribute("aria-pressed", String(show));
    toggle.textContent = show ? "図鑑へ" : "属性と間合い";
    if (show) {
      root.querySelector("audio")?.pause();
      panel.scrollTop = 0;
    }
  };
  panel
    .querySelectorAll<HTMLButtonElement>("[data-gem]")
    .forEach((b) => (b.onclick = () => choose(b.dataset.gem as Aspect)));
  cells.forEach((b, i) => {
    b.onclick = () => choose(b.dataset.from as Aspect, b.dataset.to as Aspect);
    b.onkeydown = (event) => {
      const n = ELEMENT_KEYS.length;
      const delta =
        event.key === "ArrowUp"
          ? -n
          : event.key === "ArrowDown"
            ? n
            : event.key === "ArrowLeft"
              ? -1
              : event.key === "ArrowRight"
                ? 1
                : 0;
      if (!delta) return;
      event.preventDefault();
      const next = cells[(i + delta + cells.length) % cells.length];
      next.click();
      next.focus();
    };
  });
  let turn = 0;
  panel.querySelectorAll<HTMLButtonElement>("[data-rotate]").forEach(
    (b) =>
      (b.onclick = () => {
        turn = (turn + Number(b.dataset.rotate) + 8) % 8;
        panel.querySelector("output")!.textContent = facings[turn];
        panel.querySelector(".weapon-fan")!.innerHTML = previews(turn);
      }),
  );
  choose("storm");
}
