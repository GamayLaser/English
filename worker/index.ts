import { Hono } from "hono";
import type { Env } from "./env";
import { aiRoutes } from "./routes/ai";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { handleMedia } from "./routes/media";
import { handleAppUpdateApk, handleLatestAppUpdate } from "./routes/appUpdates";
import { recordRoutes } from "./routes/records";
import { learningRoutes } from "./routes/learning";
import { nativeCors } from "./middleware/nativeCors";
import { resolveSessionUser } from "./middleware/auth";
import { createMediaTicket, isMediaAuthRequired, resolveMediaSecret } from "./services/mediaSigning";
import { isAuthRequired } from "./routes/auth";

const app = new Hono<{ Bindings: Env }>();

app.use("*", nativeCors);

app.get("/api/health", (c) =>
  c.json({
    status: "ok",
    runtime: "node",
    cardsCdnUrl: c.env.PUBLIC_CARDS_CDN_URL || "",
    mediaCdnUrl: c.env.PUBLIC_MEDIA_CDN_URL || "",
    authRequired: isAuthRequired(c.env),
    mediaAuthRequired: isMediaAuthRequired(c.env.REQUIRE_MEDIA_AUTH),
  }),
);

/** Short-lived signed media ticket for <audio>/<video>, ExoPlayer and downloads. */
app.get("/api/media-ticket", async (c) => {
  const resolved = await resolveSessionUser(c);
  if (!resolved) return c.json({ error: "请先登录" }, 401);
  const ticket = await createMediaTicket(resolveMediaSecret(c.env.MEDIA_SIGNING_SECRET), resolved.user.id);
  return c.json({ ticket, required: isMediaAuthRequired(c.env.REQUIRE_MEDIA_AUTH) }, 200, { "Cache-Control": "no-store" });
});

app.on(["GET", "HEAD"], "/api/media/*", handleMedia);
app.on(["GET", "HEAD"], "/api/app-updates/latest", handleLatestAppUpdate);
app.on(["GET", "HEAD"], "/api/app-updates/releases/*", handleAppUpdateApk);

app.route("/api/auth", authRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api", aiRoutes);
app.route("/api/private-records", recordRoutes);
app.route("/api/learning", learningRoutes);

app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

export default app;
