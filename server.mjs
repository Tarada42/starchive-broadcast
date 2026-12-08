import express from "express";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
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

// Normalises one upstream entry into { id, viewers, title, game, startedAt }.
function normalizeLiveEntry(item) {
  if (typeof item === "string") return { id: item };
  if (!item || typeof item !== "object" || typeof item.id !== "string") return null;
  const twitch = item.twitch && typeof item.twitch === "object" ? item.twitch : {};
  return {
    id: item.id,
    viewers: Number.isFinite(twitch.viewers) ? twitch.viewers : null,
    title: typeof twitch.title === "string" ? twitch.title : null,
    game: typeof twitch.game === "string" ? twitch.game : null,
    startedAt: typeof twitch.startedAt === "string" ? twitch.startedAt : null,
  };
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
    const entries = Array.isArray(body) ? body.map(normalizeLiveEntry).filter(Boolean) : [];
    liveCache = new Map(entries.map((entry) => [entry.id, entry]));
    liveCacheAt = now;
    return liveCache;
  } catch (e) {
    clearTimeout(timeout);
    if (liveCache) return liveCache; // serve stale on failure
    return new Map();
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
      "img-src 'self' https://starchive.streambox.space https://static-cdn.jtvnw.net https://burner71.streambox.space",
      "frame-src https://www.twitch.tv",
      "media-src 'self' https://starchive.streambox.space https://burner71.streambox.space",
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

// Asset version: a hash of the two files that change most, so an open tab
// cannot keep running yesterday's JavaScript after a deploy.
const ASSET_V = createHash("sha1")
  .update(readFileSync(join(__dirname, "public", "app.js")))
  .update(readFileSync(join(__dirname, "public", "styles.css")))
  .digest("hex")
  .slice(0, 10);

function sendIndex(res) {
  const html = readFileSync(join(__dirname, "public", "index.html"), "utf8").replaceAll("{{ASSET_V}}", ASSET_V);
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(html);
}

// Static files with sensible cache headers
app.use(
  express.static(join(__dirname, "public"), {
    index: false,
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

app.get("/", (req, res) => sendIndex(res));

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
    const liveState = await getLiveIds();
    const merged = roster.map((entry) => {
      const live = liveState.get(entry.id);
      return {
        ...entry,
        live: Boolean(live),
        viewers: live?.viewers ?? null,
        title: live?.title ?? null,
        game: live?.game ?? null,
        startedAt: live?.startedAt ?? null,
        lastSetAt: lastSetIndex.get(entry.id) ?? null,
      };
    });
    res.status(200).json(merged);
  } catch (e) {
    // Fallback should already be handled by getLiveIds, but keep this defensive.
    res.status(200).json(roster.map((entry) => ({ ...entry, live: false })));
  }
});

// Archive recency index: newest recorded set per DJ, read from the public listings.
const ARCHIVE_BASE = process.env.ARCHIVE_BASE || "https://starchive.streambox.space";
const ARCHIVE_SOURCES = { burner71: "https://burner71.streambox.space" };
const INDEX_FILE = join(__dirname, "data", "last-set.json");
const INDEX_REFRESH_MS = 45 * 60_000;
const lastSetIndex = new Map();

function loadIndex() {
  try {
    const raw = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
    for (const [id, ms] of Object.entries(raw.sets || {})) {
      if (Number.isFinite(ms)) lastSetIndex.set(id, ms);
    }
  } catch (err) {
    // First boot, or a corrupt file: the index starts empty and fills in the background.
  }
}

function saveIndex() {
  try {
    writeFileSync(INDEX_FILE, JSON.stringify({ updated: Date.now(), sets: Object.fromEntries(lastSetIndex) }, null, 1));
  } catch (err) {
    // A read-only filesystem is fine; the index simply will not persist.
  }
}

const MONTHS_SHORT = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

function newestDateInListing(html) {
  let newest = null;
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row;
  while ((row = rowRe.exec(html)) !== null) {
    const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{2}):(\d{2})/.exec(row[1]);
    if (!m || !(m[2] in MONTHS_SHORT)) continue;
    const ms = Date.UTC(Number(m[3]), MONTHS_SHORT[m[2]], Number(m[1]), Number(m[4]), Number(m[5]));
    if (Number.isFinite(ms) && (newest === null || ms > newest)) newest = ms;
  }
  return newest;
}

async function refreshArchiveIndex() {
  const ids = roster.map((entry) => entry.id);
  let cursor = 0;
  const worker = async () => {
    while (cursor < ids.length) {
      const id = ids[cursor++];
      const base = ARCHIVE_SOURCES[id] || ARCHIVE_BASE;
      try {
        const res = await fetch(`${base}/${encodeURIComponent(id)}/`, {
          signal: AbortSignal.timeout(12_000),
          headers: { Accept: "text/html" },
        });
        if (!res.ok) continue;
        const newest = newestDateInListing(await res.text());
        if (newest !== null) lastSetIndex.set(id, newest);
      } catch (err) {
        // One unreachable listing must not stall the rest.
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  saveIndex();
}

// Per-DJ profile (bio, socials, live title/viewers) proxied and cached.
const PROFILE_URL = process.env.PROFILE_URL || "https://webapp.streambox.space/api/dj-profile";
const PROFILE_TTL_MS = 30_000;
const PROFILE_TIMEOUT_MS = 4_000;
const profileCache = new Map();

app.get("/api/dj/:dj", async (req, res) => {
  const id = sanitizeDj(req.params.dj);
  if (!id || !rosterIds.has(id)) {
    return res.status(404).json({ error: "unknown dj" });
  }

  const now = Date.now();
  const hit = profileCache.get(id);
  if (hit && now - hit.at < PROFILE_TTL_MS) {
    return res.json(hit.data);
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), PROFILE_TIMEOUT_MS);
  try {
    const upstreamRes = await fetch(`${PROFILE_URL}?dj=${encodeURIComponent(id)}`, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);
    if (!upstreamRes.ok) throw new Error(`upstream ${upstreamRes.status}`);

    const body = await upstreamRes.json();
    const profile = body?.profile || {};
    const socials = body?.socials && typeof body.socials === "object" ? body.socials : {};
    const live = body?.live && typeof body.live === "object" ? body.live : null;

    const data = {
      id,
      name: typeof profile.displayName === "string" ? profile.displayName : null,
      avatar: typeof profile.avatar === "string" ? profile.avatar : null,
      createdAt: typeof profile.createdAt === "string" ? profile.createdAt : null,
      url: typeof profile.url === "string" ? profile.url : null,
      bio: typeof body?.bio === "string" ? body.bio : null,
      socials: Object.fromEntries(
        Object.entries(socials).filter(([, v]) => typeof v === "string" && /^https?:\/\//.test(v))
      ),
      live: live
        ? {
            isLive: Boolean(live.isLive),
            title: typeof live.title === "string" ? live.title : null,
            game: typeof live.game === "string" ? live.game : null,
            viewers: Number.isFinite(live.viewers) ? live.viewers : null,
            startedAt: typeof live.startedAt === "string" ? live.startedAt : null,
          }
        : { isLive: false, title: null, game: null, viewers: null, startedAt: null },
    };

    profileCache.set(id, { at: now, data });
    res.json(data);
  } catch (err) {
    clearTimeout(timeout);
    if (hit) return res.json({ ...hit.data, stale: true });
    res.status(502).json({ error: "profile unavailable" });
  }
});

// Per-DJ archive listing (recorded sets), proxied and cached.
const TRACKS_URL = process.env.TRACKS_URL || "https://webapp.streambox.space/api/tracks";
const ARCHIVE_TTL_MS = 10 * 60_000;
const archiveCache = new Map();

app.get("/api/archive/:dj", async (req, res) => {
  const id = sanitizeDj(req.params.dj);
  if (!id || !rosterIds.has(id)) {
    return res.status(404).json({ error: "unknown dj" });
  }

  const now = Date.now();
  const hit = archiveCache.get(id);
  if (hit && now - hit.at < ARCHIVE_TTL_MS) {
    return res.json(hit.data);
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const upstreamRes = await fetch(`${TRACKS_URL}?artist=${encodeURIComponent(id)}`, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeout);
    if (!upstreamRes.ok) throw new Error(`upstream ${upstreamRes.status}`);

    const body = await upstreamRes.json();
    const sets = (Array.isArray(body) ? body : [])
      .map((item) => ({
        id: typeof item.id === "string" ? item.id : null,
        title: typeof item.title === "string" ? item.title : null,
        url: typeof item.url === "string" ? item.url : null,
        date: typeof item.date === "string" ? item.date : null,
        size: typeof item.size === "string" ? item.size : null,
        thumbnail: typeof item.thumbnailUrl === "string" ? item.thumbnailUrl : null,
      }))
      .filter((item) => item.url && item.url.startsWith("https://"));

    archiveCache.set(id, { at: now, data: sets });
    res.json(sets);
  } catch (err) {
    clearTimeout(timeout);
    if (hit) return res.json(hit.data);
    res.status(502).json({ error: "archive unavailable" });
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
    return sendIndex(res);
  }
  res.status(404).json({ error: "Not found" });
});

// Clean 404 handler that does not leak stack traces
app.use((req, res) => {
  res.status(404).json({ error: "Not found" });
});

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadIndex();
  setTimeout(() => { refreshArchiveIndex().catch(() => {}); }, 5_000);
  setInterval(() => { refreshArchiveIndex().catch(() => {}); }, INDEX_REFRESH_MS);

  app.listen(PORT, HOST, () => {
    console.log(`STArchive Broadcast listening on ${HOST}:${PORT}`);
  });
}

export { app };
