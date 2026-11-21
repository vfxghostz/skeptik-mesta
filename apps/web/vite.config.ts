import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const atmosphereFile = fileURLToPath(new URL("./public/getlayers/atmosphere.html", import.meta.url))
const apiProxy = {
  "/api": process.env.SKEPTIK_API_URL || "http://127.0.0.1:8787",
}

export default defineConfig({
  plugins: [react()],
  define: { __GETLAYERS_ATMOSPHERE__: JSON.stringify(existsSync(atmosphereFile)) },
  server: { host: "127.0.0.1", proxy: apiProxy },
  preview: { host: "127.0.0.1", proxy: apiProxy },
})
