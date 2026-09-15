import { loadGameContent, type LoadedGameContent } from "./core/content";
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
export function loadEmbeddedContent(): LoadedGameContent {
  const content = loadGameContent(
    { text: defaultText, source: "default.fods", baseUrl: "content/default/" },
    { text: overrideText, source: "override.fods", baseUrl: "content/override/" },
  );
  const embedded = (url: string) => sounds[`../public/${decodeURI(url)}`];
  for (const source of Object.values(content.catalog.pack.audio)) {
    source.url = embedded(source.url) ?? source.url;
    if (source.fallbackUrl) source.fallbackUrl = embedded(source.fallbackUrl) ?? source.fallbackUrl;
  }
  return content;
}
