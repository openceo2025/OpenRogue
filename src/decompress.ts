/** Production assets contain the exact FODS bytes. Parse them with the same reader as local edits. */
export async function decompressWorkbook(blob: Blob): Promise<string> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("ワークブックの展開に対応したブラウザで開いてください。");
  }
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) {
    const data = blob.stream().pipeThrough(new DecompressionStream("gzip"));
    return new Response(data).text();
  }
  // Vite preview and some HTTP servers set Content-Encoding for .gz files.
  // Fetch already expanded those. Do not accept an HTML fallback as a workbook.
  if ((await blob.slice(0, 2048).text()).includes("<office:document")) return blob.text();
  throw new Error("圧縮版の形式を認識できません。");
}
