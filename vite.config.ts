import { defineConfig, type Plugin } from "vite";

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
        build: {
          outDir: "dist-standalone",
          chunkSizeWarningLimit: 8000,
          rollupOptions: { output: { inlineDynamicImports: true } },
        },
      }
    : {
        // Relative asset paths, so the build runs from any folder.
        base: "./",
        plugins: [reloadOnContentChange()],
        server: {
          port: 5173,
        },
      },
);
