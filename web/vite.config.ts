import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    // Port 3000 is already in the backend's default CORS_ORIGINS list, so the
    // web app works against a local backend without any backend changes.
    port: 3000,
    strictPort: false,
  },
  preview: {
    port: 3000,
  },
});
