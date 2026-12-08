import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

export function emojiCatalog(): Plugin {
  const fileName = "emoji/catalog.json";
  let root: string;
  function catalog() {
    const packs = existsSync(root) ? readdirSync(root, { withFileTypes: true }) : [];
    return JSON.stringify(packs.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name))
      .flatMap(({ name }) => {
        const files = readdirSync(join(root, name), { withFileTypes: true })
          .filter((entry) => entry.isFile() && /\.(png|gif|webp)$/i.test(entry.name))
          .map((entry) => entry.name).sort();
        const thumbnail = files.find((file) => /^thumbnail\./i.test(file));
        const images = files.filter((file) => !/^thumbnail\./i.test(file))
          .map((file) => ({ name: file.replace(/\.[^.]+$/, ""), asset: `${name}/${file}` }));
        return images.length ? [{ name, thumbnail: thumbnail ? `${name}/${thumbnail}` : images[0].asset, images }] : [];
      }));
  }
  return {
    name: "emoji-catalog",
    configResolved(config) { root = join(config.publicDir, "emoji"); },
    configureServer(server) {
      server.middlewares.use(`/${fileName}`, (_request, response) => {
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(catalog());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName, source: catalog() });
    },
  };
}
