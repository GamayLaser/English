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

const app = new Hono<{ Bindings: Env }>();

app.use("*", nativeCors);

app.get("/api/health", (c) =>
  c.json({
    status: "ok",
    runtime: "node",
    cardsCdnUrl: c.env.PUBLIC_CARDS_CDN_URL || "",
    mediaCdnUrl: c.env.PUBLIC_MEDIA_CDN_URL || "",
  }),
);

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
