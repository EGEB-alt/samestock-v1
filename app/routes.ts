import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/_index.tsx"),
  route("app", "routes/app.tsx", [
    index("routes/app/_index.tsx"),
    route("groups/:groupId", "routes/app/groups.$groupId.tsx"),
  ]),
  route("auth/*", "routes/auth.$.tsx"),
  route("auth/login", "routes/auth/login.tsx"),
  route("auth/callback", "routes/auth/callback.tsx"),
  route("webhooks", "routes/webhooks.tsx"),
  route("api/scan", "routes/api/scan.tsx"),
] satisfies RouteConfig;
