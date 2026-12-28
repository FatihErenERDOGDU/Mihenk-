import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Alt yolda yayın için: MIHENK_BASE=/kuyum360/ npm run build
const base = process.env.MIHENK_BASE ? `/${process.env.MIHENK_BASE.replace(/^\/+|\/+$/g, "")}/`.replace("//", "/") : "/";

export default defineConfig({
  base,
  plugins: [react()],
  server: { proxy: { "/api": "http://localhost:3000" } },
});
