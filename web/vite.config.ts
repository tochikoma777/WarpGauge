import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/runs": "http://127.0.0.1:8000",
      "/views": "http://127.0.0.1:8000",
      "/charts": "http://127.0.0.1:8000",
      "/manifests": "http://127.0.0.1:8000",
      "/health": "http://127.0.0.1:8000",
      "/environment": "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
    },
  },
});
