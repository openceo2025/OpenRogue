import type { ContentCatalog } from "../core/content";
import { ATLAS_CELL, PICTURE_PREFIX, PNG_PREFIX } from "../core/portraits";
import { escapeHtml as h } from "./html";
import "./portrait.css";

const localPictures = new Map<string,string>();
function imageUrl(key: string): string {
  if (key.startsWith(PICTURE_PREFIX) || key.startsWith(PNG_PREFIX)) return key;
  const atlas = key.split(":")[0];
  const embedded = typeof document !== "undefined" && document.getElementById("art-" + atlas)?.textContent;
  if (!embedded) return "./content/default/assets/portraits/" + atlas + ".webp";
  let url = localPictures.get(atlas);
  if (!url) {
    const pixels = Uint8Array.from(atob(embedded), c=>c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([pixels],{type:"image/webp"}));
    localPictures.set(atlas,url);
  }
  return url;
}

function location(key: string) {
  const cell = ATLAS_CELL.exec(key);
  if (!cell) return "width:100%;height:100%;left:0;top:0";
  const n = Number(cell[3])-1;
  return `width:400%;height:400%;left:${-100*(n%4)}%;top:${-100*Math.floor(n/4)}%`;
}

/** The unidentified parcel deliberately has no dependency on the actual slot. */
export function portrait(catalog: ContentCatalog, id: string, fallbackHtml = "", unknown = false): string {
  const pic = unknown ? {image:"item-16:16", fallback:undefined} : catalog.pack.portraits?.[id];
  return pictureHtml(pic, fallbackHtml);
}

export function pictureHtml(pic?: {image:string;fallback?:string}, fallbackHtml="") {
  if (!pic) return fallbackHtml;
  const {image, fallback} = pic;
  return `<span class="portrait${ATLAS_CELL.test(image) ? " atlas" : ""}" aria-hidden="true">
    <span class="portrait-frame"><img alt="" draggable="false" decoding="async"
      style="${location(image)}" src="${h(imageUrl(image))}"${fallback ? ' data-original="'+h(fallback)+'"' : ""}></span>
    ${fallbackHtml ? '<span class="portrait-pixel">'+fallbackHtml+'</span>' : ""}
  </span>`;
}

/** Keep the large drawing inside the same dialog and its existing scroll area. */
export function enlargeable(html:string, label:string) {
  return `<button type="button" class="detail-picture" data-action="expand-picture"
    aria-label="${h(label)}の絵を拡大" aria-expanded="false">${html}</button>`;
}

// Malformed compressed data can pass its file header and still fail the decoder.
// No extra request on a good override, one fallback at most on a bad one.
if (typeof document !== "undefined") document.addEventListener("error", event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.matches(".portrait-frame > img")) return;
  const root = image.closest(".portrait");
  const original = image.dataset.original;
  if (original && (ATLAS_CELL.test(original) || original.startsWith(PICTURE_PREFIX) || original.startsWith(PNG_PREFIX))) {
    delete image.dataset.original;
    root?.classList.toggle("atlas", ATLAS_CELL.test(original));
    image.style.cssText = location(original);
    image.src = imageUrl(original);
  } else root?.classList.add("no-picture");
}, true);
