import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";

const isProduction = process.env.NODE_ENV === "production";

const rawApiKey = process.env.SHOPIFY_API_KEY?.trim() || "";
const rawApiSecret = process.env.SHOPIFY_API_SECRET?.trim() || "";
const rawAppUrl = (process.env.APP_URL || process.env.SHOPIFY_APP_URL || "").trim();

const PLACEHOLDER_KEYS = new Set(["test_api_key", "your-client-id"]);
const PLACEHOLDER_SECRETS = new Set(["test_api_secret"]);
const PLACEHOLDER_URLS = new Set([
  "https://your-app-url.run.app",
  "http://your-app-url.run.app",
  "your-app-url.run.app",
  "https://example.com",
]);

function isInvalidProductionAppUrl(url: string): boolean {
  if (!url || PLACEHOLDER_URLS.has(url) || url.includes("your-app-url.run.app")) {
    return true;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol !== "https:" && parsed.protocol !== "http:";
  } catch {
    return true;
  }
}

if (isProduction) {
  const invalidVars: string[] = [];

  if (!rawApiKey || PLACEHOLDER_KEYS.has(rawApiKey)) {
    invalidVars.push("SHOPIFY_API_KEY");
  }

  if (!rawApiSecret || PLACEHOLDER_SECRETS.has(rawApiSecret)) {
    invalidVars.push("SHOPIFY_API_SECRET");
  }

  if (isInvalidProductionAppUrl(rawAppUrl)) {
    invalidVars.push("APP_URL (or SHOPIFY_APP_URL)");
  }

  if (invalidVars.length > 0) {
    throw new Error(
      `SameStock production startup failed. Missing or placeholder environment variables: ${invalidVars.join(", ")}.`,
    );
  }
}

const shopify = shopifyApp({
  apiKey: rawApiKey || "test_api_key",
  apiSecretKey: rawApiSecret || "test_api_secret",
  apiVersion: ApiVersion.October26,
  scopes:
    process.env.SHOPIFY_SCOPES?.split(",") ||
    ["read_products", "read_inventory", "read_locations", "write_inventory"],
  appUrl: rawAppUrl || "https://your-app-url.run.app",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = ApiVersion.October26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
