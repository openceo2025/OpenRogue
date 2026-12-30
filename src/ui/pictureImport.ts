import { PNG_PREFIX, validPicture } from "../core/portraits";
import { StudioIssue } from "../core/studio";

/** Local raster import. No file name, external URL or original photo metadata
 * travels with the exported workbook. Keep portrait aspect and transparency. */
export async function importPicture(file: File) {
  if (file.size>12_000_000) throw new StudioIssue("12MB以下の画像を選んでください。");
  const head = new Uint8Array(await file.slice(0,12).arrayBuffer());
  const has = (at:number, ...bytes:number[])=>bytes.every((n,i)=>head[at+i]===n);
  if (!has(0,137,80,78,71,13,10,26,10) && !has(0,255,216,255) &&
      !(has(0,82,73,70,70) && has(8,87,69,66,80))) {
    throw new StudioIssue("PNG・JPEG・WebPのいずれかを選んでください。");
  }
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    try { await image.decode(); } catch { throw new StudioIssue("画像を開けません。別の画像を選んでください。"); }
    const {naturalWidth:w, naturalHeight:h}=image;
    if (!w || !h || w*h>32_000_000) throw new StudioIssue("画像の縦横を小さくして、もう一度お試しください。");
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d");
    if (!ctx) throw new StudioIssue("画像の変換を開始できません。");
    for (const side of [384,320,256,192,128,96,72]) {
      const scale=Math.min(1,side/Math.max(w,h));
      canvas.width=Math.max(1,Math.round(w*scale));
      canvas.height=Math.max(1,Math.round(h*scale));
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for (const q of [.9,.79,.65]) {
        const data=canvas.toDataURL("image/webp",q);
        if (validPicture(data)) return data;
        // Some mobile browsers return PNG for an unsupported WebP encoder.
        if (data.startsWith(PNG_PREFIX)) break;
      }
    }
    throw new StudioIssue("この画像を変換できません。画像を小さくしてもう一度お試しください。");
  } finally { URL.revokeObjectURL(image.src); }
}
