import type { LoadedGameContent } from "./core/content";
import { loadWithAudio, type StudioSources } from "./core/studio";
import defaultText from "../public/content/default/default.fods?raw";
import overrideText from "../public/content/override/override.fods?raw";

/** Every sound of both workbooks' folders as data URLs, keyed by path. */
const sounds = import.meta.glob<string>("../public/content/*/assets/audio/*.{wav,ogg,mp3}", {
  query: "?inline",
  import: "default",
  eager: true,
});

/**
 * Loads the workbooks built into the standalone script. Sound paths become data URLs, so the game
 * runs where it may not fetch files, such as a page shared as an artifact.
 */
export function loadEmbeddedContent(): { content: LoadedGameContent; sources: StudioSources } {
  const sources: StudioSources = {
    defaults: { text: defaultText, source: "default.fods", baseUrl: "content/default/" },
    override: { text: overrideText, source: "override.fods", baseUrl: "content/override/" },
    mapAudio: (url) => sounds[`../public/${decodeURI(url)}`] ?? url,
  };
  return { content: loadWithAudio(sources), sources };
}
