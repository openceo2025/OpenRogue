import { attackCells, CLOCKWISE, PATTERNS, type Reach } from "../core/armory";
import { EDGES, ELEMENTS, ELEMENT_KEYS, factor, matchup, type Element as Aspect } from "../core/elements";
import { keysOf } from "../core/adventure";
import "./battleAtlas.css";

const gems: Record<Aspect, [number, number, string]> = {
  fire: [160, 37, "#ff8d70"],
  earth: [279, 123, "#eabb71"],
  metal: [233, 263, "#d6e5eb"],
  water: [87, 263, "#72c4ff"],
  wood: [41, 123, "#a2df7a"],
};
const menu = (k: Aspect) => {
  const [x, y, color] = gems[k];
  return `<button type="button" data-gem="${k}" style="--gem:${color};top:${y / 3.2}%;left:${x / 3.2}%"
    aria-pressed="false" aria-label="${ELEMENTS[k]}属性">${ELEMENTS[k]}<span aria-hidden="true"></span></button>`;
};
function connection(a: Aspect, b: Aspect, kind: "two" | "boost") {
  const [x, y] = gems[a],
    [xx, yy] = gems[b];
  const len = Math.hypot(xx - x, yy - y);
  const dx = (xx - x) / len,
    dy = (yy - y) / len;
  const gap = dy < -0.72 ? 47 : 33;
  return `<path d="M${x + dx * 30} ${y + dy * 30} L${xx - dx * gap} ${yy - dy * gap}"
    fill="none" stroke="var(--${kind})" marker-end="url(#or-${kind})"/>`;
}

const facings = ["上", "右上", "右", "右下", "下", "左下", "左", "左上"];
export function shapePreview(pattern: Reach, turn = 0) {
  const cells = attackCells({ x: 2, y: 2 }, CLOCKWISE[turn], pattern, () => true);
  return `<span class="area-diagram" aria-label="${facings[turn]}向き・${(typeof pattern === "string" ? PATTERNS[pattern] : pattern.map(p => PATTERNS[p]).join("・"))}" role="img">${Array.from(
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
       <h3>五つの属性 <small>攻撃する属性をタップ</small></h3>
       <div class="atlas-key"><span>星の矢印　2倍</span><span>外周の矢印　1.5倍</span></div>
       <div class="element-dial">
         <svg viewBox="0 0 320 320" aria-hidden="true">
           <defs>${["two", "boost"].map((k) => `<marker id="or-${k}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 L2 4 Z" fill="var(--${k})"/></marker>`).join("")}</defs>
           <circle cx="160" cy="162" r="126" fill="#102133" stroke="#395069" stroke-dasharray="1 6" stroke-width="2"/>
           <g opacity=".5" stroke-width="2.4">
            ${ELEMENT_KEYS.map((k) => connection(k, EDGES[k].double, "two") + connection(k, EDGES[k].boost, "boost")).join("")}
           </g>
           <g data-links stroke-width="3.8"></g>
         </svg>
         <div class="dial-center" aria-hidden="true"></div>
         ${ELEMENT_KEYS.map(menu).join("")}
       </div>
       <div class="atlas-insight" aria-live="polite"></div>
     </div>
     <div>
       <h3>相性表 <small>行が攻撃、列が防御</small></h3>
       <table aria-label="攻撃属性ごとの倍率">
         <thead><tr><th>×</th>${ELEMENT_KEYS.map((k) => `<th scope="col">${ELEMENTS[k]}</th>`).join("")}</tr></thead>
         <tbody>${ELEMENT_KEYS.map(
           (a) =>
             `<tr data-attacker="${a}"><th scope="row">${ELEMENTS[a]}</th>${ELEMENT_KEYS.map((b) => {
               const f = matchup(a, b);
               return `<td data-factor="${factor(f)}"><button type="button" data-from="${a}" data-to="${b}" tabindex="-1"
             aria-label="${ELEMENTS[a]}から${ELEMENTS[b]}へ${factor(f)}倍">${factor(f)}</button></td>`;
             }).join("")}</tr>`,
         ).join("")}</tbody>
       </table>
       <div class="atlas-pair" aria-live="polite"></div>
       <p>表をタップすると攻守が逆のときも比べられます。武器は敵に与える倍率、盾は敵から受ける倍率です。同属性と無属性は等倍です。</p>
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
  function choose(k: Aspect, defender: Aspect = EDGES[k].double) {
    const { boost, double, why, secondary } = EDGES[k];
    panel.querySelector(".dial-center")!.textContent = ELEMENTS[k] + "の攻撃";
    panel.querySelectorAll<HTMLButtonElement>("[data-gem]").forEach((b) => {
      const name = b.dataset.gem as Aspect,
        ratio = matchup(k, name);
      b.setAttribute("aria-pressed", String(name === k));
      b.setAttribute("aria-label", ELEMENTS[name] + "属性　" + ELEMENTS[k] + "から" + factor(ratio) + "倍");
      b.querySelector("span")!.textContent = name === k ? "" : "×" + factor(ratio);
      b.dataset.value = ratio > 1 ? "up" : "down";
    });
    for (const b of cells) {
      const selected = b.dataset.from === k && b.dataset.to === defender;
      b.tabIndex = selected ? 0 : -1;
      b.setAttribute("aria-pressed", String(selected));
    }
    const pair = (a: Aspect, b: Aspect) =>
      `<span>${ELEMENTS[a]} → ${ELEMENTS[b]}　<b>${factor(matchup(a, b))}倍</b></span>`;
    panel.querySelector(".atlas-pair")!.innerHTML = pair(k, defender) + pair(defender, k);
    panel
      .querySelectorAll<HTMLElement>("[data-attacker]")
      .forEach((row) => row.classList.toggle("chosen", row.dataset.attacker === k));
    panel.querySelector("[data-links]")!.innerHTML = connection(k, double, "two") + connection(k, boost, "boost");
    panel.querySelector(".atlas-insight")!.innerHTML = `
      <div><b>×2　${ELEMENTS[double]}</b>${why}</div>
      <div><b>×1.5　${ELEMENTS[boost]}</b>${secondary}</div>
      <small>逆向きなら 2倍 → 1/2倍、1.5倍 → 2/3倍</small>`;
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
  choose("fire");
}
