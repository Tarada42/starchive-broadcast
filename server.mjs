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

// Roster data (read-only production snapshot).
const roster = JSON.parse(readFileSync(join(__dirname, "data", "djs.json"), "utf8"));
const rosterIds = new Set(roster.map((dj) => dj.id));

// Live-state merge
const LIVE_STATE_URL = process.env.LIVE_STATE_URL || "https://webapp.streambox.space/api/live";
const LIVE_CACHE_TTL_MS = 20_000;
const LIVE_FETCH_TIMEOUT_MS = 3_000;
let liveCache = null;
let liveCacheAt = 0;

function normalizeLiveId(item) {
  if (typeof item === "string") return item;
  if (item && typeof item === "object" && typeof item.id === "string") return item.id;
  return null;
}

async function getLiveIds() {
  const now = Date.now();
  if (liveCache && now - liveCacheAt < LIVE_CACHE_TTL_MS) {
    return liveCache;
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), LIVE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(LIVE_STATE_URL, {
      signal: ctrl.signal,
      headers: { "Accept": "application/json" },
    });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`upstream ${res.status}`);
    const body = await res.json();
    const ids = new Set(
      Array.isArray(body)
        ? body.map(normalizeLiveId).filter(Boolean)
        : []
    );
    liveCache = ids;
    liveCacheAt = now;
    return ids;
  } catch (e) {
    clearTimeout(timeout);
    if (liveCache) return liveCache; // serve stale on failure
    return new Set();
  }
}

// Stream relay limits
const MAX_CONCURRENT_STREAMS = Number(process.env.MAX_CONCURRENT_STREAMS || 80);
const MAX_STREAMS_PER_IP = Number(process.env.MAX_STREAMS_PER_IP || 4);
const STREAM_UPSTREAM_URL = process.env.STREAM_UPSTREAM_URL || "https://live.streambox.space";
let activeStreams = 0;
const streamsByIp = new Map();

function sanitizeDj(raw) {
  return String(raw || "").replace(/[^A-Za-z0-9_]/g, "");
}

function clientIp(req) {
  return req.headers["cf-connecting-ip"] || req.socket?.remoteAddress || "unknown";
}

const app = express();
app.disable("x-powered-by");

// Security headers
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' https://starchive.streambox.space https://static-cdn.jtvnw.net",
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

// Roster API (merged with live state)
app.get("/api/roster", async (req, res) => {
  try {
    const liveIds = await getLiveIds();
    const merged = roster.map((entry) => ({
      ...entry,
      live: liveIds.has(entry.id),
    }));
    res.status(200).json(merged);
  } catch (e) {
    // Fallback should already be handled by getLiveIds, but keep this defensive.
    res.status(200).json(roster.map((entry) => ({ ...entry, live: false })));
  }
});

// Playlist pointer (points at the upstream HQ stream)
app.get("/stream/:dj.m3u", (req, res) => {
  const dj = sanitizeDj(req.params.dj);
  if (!dj) return res.status(400).type("text/plain").send("missing dj");
  const href = `${STREAM_UPSTREAM_URL}/${dj}_hq`;
  res.status(200);
  res.setHeader("Content-Type", "audio/x-mpegurl");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("Cache-Control", "no-cache");
  res.end(href + "\n");
});

// Audio relay with allowlist and concurrency caps
app.get("/stream/:dj", async (req, res) => {
  const dj = sanitizeDj(req.params.dj);
  if (!dj) return res.status(400).type("text/plain").send("missing dj");
  if (!rosterIds.has(dj)) {
    return res.status(404).json({ error: "Not found" });
  }

  const ip = clientIp(req);
  if (activeStreams >= MAX_CONCURRENT_STREAMS) {
    res.setHeader("Retry-After", "30");
    return res.status(503).type("text/plain").send("too many listeners right now");
  }
  const ipOpen = streamsByIp.get(ip) || 0;
  if (ipOpen >= MAX_STREAMS_PER_IP) {
    res.setHeader("Retry-After", "30");
    return res.status(429).type("text/plain").send("too many streams from this connection");
  }

  activeStreams += 1;
  streamsByIp.set(ip, ipOpen + 1);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeStreams = Math.max(0, activeStreams - 1);
    const left = (streamsByIp.get(ip) || 1) - 1;
    if (left <= 0) streamsByIp.delete(ip);
    else streamsByIp.set(ip, left);
  };
  res.on("close", release);
  res.on("finish", release);
  req.on("close", release);

  const up = `${STREAM_UPSTREAM_URL}/${dj}_hq`;
  let ctrl;
  try {
    ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 30_000);
    const upstream = await fetch(up, {
      signal: ctrl.signal,
      headers: { "User-Agent": "STArchive-Broadcast/1.0", "Accept": "audio/mpeg" },
    });
    clearTimeout(timeout);
    if (!upstream.ok) {
      release();
      return res.status(502).type("text/plain").send("upstream " + upstream.status);
    }

    res.status(200);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const reader = upstream.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }
    res.end();
  } catch (e) {
    try {
      if (!res.headersSent) res.status(502).type("text/plain").send("proxy error");
      else res.destroy();
    } catch {}
  } finally {
    if (ctrl) { try { ctrl.abort(); } catch {} }
    release();
  }
});

// Deep links for known DJs
app.get("/:dj", (req, res) => {
  const dj = String(req.params.dj || "");
  if (rosterIds.has(dj)) {
    return res.sendFile(join(__dirname, "public", "index.html"));
  }
  res.status(404).json({ error: "Not found" });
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
