import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig({
  plugins: [nodePolyfills({ include: ["buffer"], globals: { Buffer: true } })],
  worker: { format: "es" },
  server: { port: 5173 },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
