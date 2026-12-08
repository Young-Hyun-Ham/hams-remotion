import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { emojiCatalog } from "./server/emoji-catalog.ts";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), emojiCatalog()],
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
  preview: { proxy: { "/api": "http://127.0.0.1:8787" } },
});
