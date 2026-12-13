import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-static";

export default defineConfig({
  plugins: [
    sveltekit({
      // Single-page app: the Fastify server serves build/ and falls back to index.html
      adapter: adapter({ pages: "build", assets: "build", fallback: "index.html", strict: false }),
    }),
  ],
  server: {
    port: 5173,
    // During development, API calls go to the local Fastify server
    proxy: { "/api": "http://127.0.0.1:3320" },
  },
});
