import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

// Only the two canonical FODS files are inputs. These derived bytes are never read by the editor.
function compressedBook(name: string) {
  return gzipSync(readFileSync(`public/content/${name}/${name}.fods`), { level: 9 });
}

function workbookAssets(standalone = false): Plugin {
  const books = "virtual:open-rogue-books";
  return {
    name: "open-rogue-workbooks",
    apply: "build",
    resolveId(id) {
      if (id === books) return "\0" + books;
    },
    load(id) {
      if (id !== "\0" + books) return;
      const encoded = ["default", "override"].map((name) => compressedBook(name).toString("base64"));
      return "export default " + JSON.stringify(encoded);
    },
    generateBundle() {
      if (!standalone)
        this.emitFile({ type: "asset", fileName: "content/default/default.fods.gz", source: compressedBook("default") });
    },
  };
}

/** Preserve the usual HTML, JS and CSS and also produce a portable document for local play. */
function singlePage(): Plugin {
  return {
    name: "open-rogue-portable",
    enforce: "post",
    writeBundle(options, bundle) {
      const entry = bundle["index.html"];
      if (!entry || entry.type !== "asset") this.error("Missing standalone HTML.");
      const read = (path: string) => {
        const file = bundle[path.replace(/^\.\//, "")];
        if (!file) this.error("Missing inline resource " + path);
        return String(file.type === "chunk" ? file.code : file.source);
      };
      const source = String(entry.source)
        .replace(
          /<script [^>]*src="([^"]+)"[^>]*><\/script>/g,
          (_, path) => '<script type="module">' + read(path).replace(/<\/script/gi, "<\\/script") + "</script>",
        )
        .replace(/<link [^>]*href="([^"]+\.css)"[^>]*>/g, (_, path) => "<style>" + read(path) + "</style>");
      if (!source.includes('<script type="module">') || !source.includes("<style>"))
        this.error("Standalone resources could not be inlined.");
      if (!options.dir) this.error("Missing standalone output directory.");
      // Read after Vite has replaced its module preload markers.
      // Keep the mobile build lazy. Only the portable file carries every WebP, outside the JS bundle.
      const art = "public/content/default/assets/portraits";
      const images = readdirSync(art).filter(file => /^(player|enemy|item)-\d\d\.webp$/.test(file)).sort()
        .map(file => '<script type="application/octet-stream" id="art-' + file.slice(0,-5) + '">' +
          readFileSync(resolve(art,file)).toString("base64") + "</script>").join("\n");
      // Phaser contains a literal closing body tag in its SVG loader. An earlier
      // match would splice the images into JavaScript and corrupt the whole page.
      const end = source.lastIndexOf("</body>");
      if (end < 0 || end <= source.lastIndexOf("</script>")) this.error("Missing standalone body end.");
      writeFileSync(resolve(options.dir, "OpenRogue.html"), source.slice(0,end) + images + source.slice(end));
    },
  };
}

/** Reloads the page when a workbook or content file changes, so saving in a spreadsheet app restarts the playtest. */
function reloadOnContentChange(): Plugin {
  return {
    name: "open-rogue-content-reload",
    configureServer(server) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onChange = (file: string) => {
        const path = file.replace(/\\/g, "/");
        if (!path.includes("/public/content/") || path.includes("/.~lock.")) return;
        clearTimeout(timer);
        timer = setTimeout(() => server.ws.send({ type: "full-reload" }), 200);
      };
      server.watcher.on("add", onChange);
      server.watcher.on("change", onChange);
    },
  };
}

export default defineConfig(({ mode }) =>
  mode === "standalone"
    ? {
        // One script with the workbooks and sounds inside, for hosts that serve the page but do not let it fetch files.
        base: "./",
        publicDir: false,
        plugins: [workbookAssets(true), singlePage()],
        build: {
          outDir: "dist-standalone",
          chunkSizeWarningLimit: 8000,
          rollupOptions: { output: { inlineDynamicImports: true } },
        },
      }
    : {
        // Relative asset paths, so the build runs from any folder.
        base: "./",
        plugins: [reloadOnContentChange(), workbookAssets()],
        server: {
          port: 5173,
        },
      },
);
