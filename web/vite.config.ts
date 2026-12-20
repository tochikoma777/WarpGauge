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
      "/coverage": "http://127.0.0.1:8000",
      "/diagnosis": "http://127.0.0.1:8000",
      "/candidates": "http://127.0.0.1:8000",
      "/builds": "http://127.0.0.1:8000",
      "/sources": "http://127.0.0.1:8000",
      "/revisions": "http://127.0.0.1:8000",
      "/previews": "http://127.0.0.1:8000",
      "/evaluations": "http://127.0.0.1:8000",
    },
  },
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.*"],
    },
  },
});
