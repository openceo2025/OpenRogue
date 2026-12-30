/** Full-size illustrations are presentation data. They never enter a run or a replay hash. */
export interface Portrait {
  image: string;
  /** Kept so that a picture the browser cannot decode can still fall back, one row at a time. */
  fallback?: string;
}

export const ATLAS_CELL = /^(player|enemy|item)-(0[1-9]|1[0-6]):(0[1-9]|1[0-6])$/;
export const PORTRAIT_SLOT = /^(player|enemy|item)-(00[1-9]|0[1-9]\d|1\d\d|2[0-4]\d|25[0-5])$/;
export const PICTURE_PREFIX = "data:image/webp;base64,";
export const PNG_PREFIX = "data:image/png;base64,";
export const MAX_PICTURE_TEXT = 32_000;
export const MAX_PICTURE_SIDE = 512;

/** Accept one small still WebP, PNG or a cell in the shipped collection. No external URLs. */
export function validPicture(value: string): boolean {
  if (ATLAS_CELL.test(value)) return true;
  const prefix = value.startsWith(PNG_PREFIX) ? PNG_PREFIX : PICTURE_PREFIX;
  if (value.length > MAX_PICTURE_TEXT || !value.startsWith(prefix)) return false;
  const data = value.slice(prefix.length);
  if (!data.length || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false;
  let bytes: string;
  try { bytes = atob(data); } catch { return false; }
  const num = (at: number, length: number) => {
    let result = 0;
    for (let i = length - 1; i >= 0; i--) result = result * 256 + bytes.charCodeAt(at + i);
    return result;
  };
  if (prefix===PNG_PREFIX) {
    if (!bytes.startsWith("\x89PNG\r\n\x1a\n") || bytes.slice(12,16)!=="IHDR") return false;
    const int = (offset:number) => (num(offset,1)*256+num(offset+1,1))*65536 + num(offset+2,1)*256 + num(offset+3,1);
    if (int(8)!==13 || ![int(16),int(20)].every(n=>n>0 && n<=MAX_PICTURE_SIDE)) return false;
    let pixels=false;
    for (let pos=8;pos+12<=bytes.length;) {
      const length=int(pos), tag=bytes.slice(pos+4,pos+8);
      if (tag==="acTL" || (tag==="IHDR" && pos!==8)) return false;
      if (tag==="IDAT" && length>0) pixels=true;
      if (tag==="IEND") return pixels && length===0 && pos+12===bytes.length;
      pos+=length+12;
    }
    return false;
  }
  if (bytes.length < 26 || bytes.slice(0, 4) !== "RIFF" || num(4, 4) !== bytes.length - 8 ||
      bytes.slice(8, 12) !== "WEBP") return false;
  const fits = (width: number, height: number) =>
    width > 0 && height > 0 && width <= MAX_PICTURE_SIDE && height <= MAX_PICTURE_SIDE;
  let frame = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const tag = bytes.slice(offset, offset + 4);
    const size = num(offset + 4, 4);
    const start = offset + 8;
    if (!size || start + size > bytes.length) return false;
    if (tag === "VP8X") {
      if (offset !== 12 || size !== 10 || (num(start, 1) & 2) ||
          !fits(num(start + 4, 3) + 1, num(start + 7, 3) + 1)) return false;
    } else if (tag === "VP8 ") {
      if (frame || size <= 10 || num(start + 3, 3) !== 0x2a019d ||
          !fits(num(start + 6, 2) & 0x3fff, num(start + 8, 2) & 0x3fff)) return false;
      frame = true;
    } else if (tag === "VP8L") {
      const bits = num(start + 1, 4);
      if (frame || size <= 5 || num(start, 1) !== 0x2f ||
          !fits((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)) return false;
      frame = true;
    } else if (tag === "ANIM" || tag === "ANMF") return false;
    offset = start + size + size % 2;
  }
  return frame && offset === bytes.length;
}
