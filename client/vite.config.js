import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Proxy API + WebSocket traffic to the gateway during development so the client
// can use same-origin relative URLs. Override the target with VITE_API_TARGET.
const target = process.env.VITE_API_TARGET || "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target, changeOrigin: true },
      "/ws": { target, ws: true },
    },
  },
});
