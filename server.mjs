import express from "express";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = process.env.PORT || 8080;
const VERSION = process.env.npm_package_version || "0.1.0";

// Placeholder roster data. Replace with a real store or upstream API later.
const roster = JSON.parse(readFileSync(join(__dirname, "data", "djs.json"), "utf8"));

const app = express();

// Security headers
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' https://starchive.streambox.space; frame-src https://www.twitch.tv;"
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
      } else {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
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
  app.listen(PORT, () => {
    console.log(`STArchive Broadcast listening on port ${PORT}`);
  });
}

export { app };
