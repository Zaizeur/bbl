/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Port fixe attendu par tauri.conf.json (devUrl).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  // Jamais de police en `data:` : la CSP (default-src 'self') la refuserait.
  build: { target: "es2022", assetsInlineLimit: (file: string) => (file.endsWith(".woff2") ? false : undefined) },
  test: { environment: "jsdom" },
});
