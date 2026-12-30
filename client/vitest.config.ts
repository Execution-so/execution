import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    root: __dirname,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    css: false,
    // The site is tested before launch whatever the shell or .env says; a test that needs launch mocks @/lib/launch.
    env: { VITE_PUBLIC_LAUNCH: "", VITE_PUBLIC_SOURCE: "" },
    // Treat binary assets (images, fonts, video) as empty string modules in tests
    // so components that import them (wordmark, hero video, etc.) resolve cleanly.
    assets: ["**/*.{png,jpg,jpeg,gif,svg,webp,mp4,woff,woff2,ttf,eot}"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@shared": path.resolve(__dirname, "..", "shared"),
      "@assets": path.resolve(__dirname, "..", "attached_assets"),
    },
  },
});
