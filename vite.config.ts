import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";

// Shopify CLI bazı sürümlerde app URL'yi HOST olarak geçiriyor.
// Bunu SHOPIFY_APP_URL'e taşıyoruz ki Vite doğru tunnel hostunu izinli saysın.
if (
  process.env.HOST &&
  (!process.env.SHOPIFY_APP_URL ||
    process.env.SHOPIFY_APP_URL === process.env.HOST)
) {
  process.env.SHOPIFY_APP_URL = process.env.HOST;
  delete process.env.HOST;
}

const host = new URL(
  process.env.SHOPIFY_APP_URL || "http://localhost"
).hostname;

const hmrConfig =
  host === "localhost"
    ? {
        protocol: "ws" as const,
        host: "localhost",
        port: 64999,
        clientPort: 64999,
      }
    : {
        protocol: "wss" as const,
        host,
        port: Number(process.env.FRONTEND_PORT || 8002),
        clientPort: 443,
      };

export default defineConfig({
  plugins: [reactRouter()],

  server: {
    port: Number(process.env.PORT || 3000),

    allowedHosts: [host],

    cors: {
      preflightContinue: true,
    },

    hmr: hmrConfig,

    fs: {
      allow: ["app", "node_modules"],
    },
  },

  build: {
    target: "esnext",
    assetsInlineLimit: 0,
  },
});
