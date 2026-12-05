import express from "express";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const pkg = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8"));
const VERSION = pkg.version;

// Placeholder roster data. Replace with a real store or upstream API later.
const roster = JSON.parse(readFileSync(join(__dirname, "data", "djs.json"), "utf8"));

const app = express();
app.disable("x-powered-by");

// Security headers
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' https://starchive.streambox.space",
      "frame-src https://www.twitch.tv",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; ") + ";"
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Static files with sensible cache headers
app.use(
  express.static(join(__dirname, "public"), {
    setHeaders: (res, path) => {
      if (path.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      } else if (/\.(css|js)$/.test(path)) {
        // unversioned filenames: revalidate so a deploy is picked up immediately
        res.setHeader("Cache-Control", "no-cache");
      } else {
        res.setHeader("Cache-Control", "public, max-age=604800");
      }
    },
  })
);

// Health endpoint
app.get("/healthz", (req, res) => {
  res.status(200).json({
    status: "ok",
    uptime: process.uptime(),
    version: VERSION,
  });
});

// Roster API
app.get("/api/roster", (req, res) => {
  res.status(200).json(roster);
});

// Clean 404 handler that does not leak stack traces
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  app.listen(PORT, HOST, () => {
    console.log(`STArchive Broadcast listening on ${HOST}:${PORT}`);
  });
}

export { app };
