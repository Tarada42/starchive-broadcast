import http from "node:http";
import { describe, it, before, after } from "node:test";
import assert from "node:assert";

// Configure environment before the app module is evaluated.
process.env.MAX_STREAMS_PER_IP = "2";
process.env.MAX_CONCURRENT_STREAMS = "10";

// Stub upstream server: serves the live-state endpoint and the HQ stream endpoint.
const upstreamSockets = new Set();
const upstreamRequests = new Set();
const upstream = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    upstreamRequests.add(req.url);
    if (req.url === "/api/artists") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify([{ id: "viciouscode", name: "viciouscode", displayName: "viciouscode", date: "08-Dec-2026 18:31" }]));
      return;
    }
    if (req.url.startsWith("/api/tracks")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify([
        { id: "a__b.mp4", title: "Jun 13, 2026 — 22:31", url: "https://starchive.example/b.mp4", date: "13-Jun-2026 22:31", size: "1.2 MiB", thumbnailUrl: "https://starchive.example/t.jpg" },
      ]));
      return;
    }
    if (req.url.startsWith("/api/dj-profile")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        dj: "viciouscode",
        bio: "Test bio",
        socials: { twitch: "https://www.twitch.tv/viciouscode" },
        profile: { displayName: "ViciousCode", avatar: "https://example.test/a.png", createdAt: "2013-11-14T22:07:21Z", url: "https://www.twitch.tv/viciouscode" },
        live: { isLive: true, title: "Test show", game: "DJs", viewers: 48, startedAt: "2026-12-08T17:30:04Z" },
      }));
      return;
    }
    if (req.url === "/api/live") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify([]));
      return;
    }
    // Any other path is treated as an HQ stream that stays open.
    res.statusCode = 200;
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("X-Accel-Buffering", "no");
    res.write(Buffer.from([0xff, 0xfb, 0x90, 0x00])); // dummy MP3 frame header
    // Intentionally keep the response open so the relay counts it as active.
  });
  s.on("connection", (socket) => {
    upstreamSockets.add(socket);
    socket.on("close", () => upstreamSockets.delete(socket));
  });
  s.listen(0, "127.0.0.1", () => resolve(s));
});
const upstreamPort = upstream.address().port;
process.env.LIVE_STATE_URL = `http://127.0.0.1:${upstreamPort}/api/live`;
process.env.STREAM_UPSTREAM_URL = `http://127.0.0.1:${upstreamPort}`;
process.env.PROFILE_URL = `http://127.0.0.1:${upstreamPort}/api/dj-profile`;
process.env.TRACKS_URL = `http://127.0.0.1:${upstreamPort}/api/tracks`;
process.env.ARTISTS_URL = `http://127.0.0.1:${upstreamPort}/api/artists`;

const { app } = await import("../server.mjs");

let server;
let baseUrl;

describe("STArchive Broadcast server", () => {
  before(() => {
    return new Promise((resolve, reject) => {
      server = app.listen(0, "127.0.0.1", (err) => {
        if (err) {
          reject(err);
          return;
        }
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    // Tear down all open upstream sockets first so pending relays error out
    // instead of waiting for their 30 s upstream timeout.
    for (const socket of upstreamSockets) {
      try { socket.destroy(); } catch {}
    }
    await new Promise((resolve) => upstream.close(resolve));
    await new Promise((resolve) => server.close(resolve));
  });

  it("returns ok from /healthz", async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, "ok");
    assert.ok(typeof body.uptime === "number" && body.uptime >= 0);
    assert.ok(typeof body.version === "string" && body.version.length > 0);
  });

  it("returns roster entries with all expected fields and a live flag", async () => {
    const res = await fetch(`${baseUrl}/api/roster`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body));
    assert.ok(body.length > 0, "roster should not be empty");

    const expectedKeys = ["id", "name", "avatar", "twitch", "genre", "followers", "live"];
    for (const entry of body) {
      for (const key of expectedKeys) {
        assert.ok(key in entry, `expected key ${key} in entry ${JSON.stringify(entry)}`);
      }
      assert.strictEqual(typeof entry.live, "boolean");
    }
  });

  it("exposes lastSeenAt parsed from the archive listing", async () => {
    const res = await fetch(`${baseUrl}/api/roster`);
    const body = await res.json();
    const entry = body.find((d) => d.id === "viciouscode");
    assert.ok(entry, "viciouscode should be in the roster");
    assert.strictEqual(typeof entry.lastSeenAt, "number");
    assert.ok(entry.lastSeenAt > 0);
  });

  it("serves a normalised profile for a known DJ", async () => {
    const res = await fetch(`${baseUrl}/api/dj/viciouscode`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.id, "viciouscode");
    assert.strictEqual(body.bio, "Test bio");
    assert.strictEqual(body.socials.twitch, "https://www.twitch.tv/viciouscode");
    assert.strictEqual(body.live.isLive, true);
    assert.strictEqual(body.live.viewers, 48);
  });

  it("returns a normalised archive listing for a known DJ", async () => {
    const res = await fetch(`${baseUrl}/api/archive/viciouscode`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body));
    assert.strictEqual(body.length, 1);
    assert.strictEqual(body[0].url, "https://starchive.example/b.mp4");
    assert.strictEqual(body[0].size, "1.2 MiB");
  });

  it("returns 404 for an archive request for an unknown DJ", async () => {
    const res = await fetch(`${baseUrl}/api/archive/not-a-real-dj`);
    assert.strictEqual(res.status, 404);
  });

  it("returns 404 for a profile request for an unknown DJ", async () => {
    const res = await fetch(`${baseUrl}/api/dj/not-a-real-dj`);
    assert.strictEqual(res.status, 404);
  });

  it("sets CSP header containing Twitch frame-src", async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    const csp = res.headers.get("content-security-policy");
    assert.ok(csp.includes("frame-src https://www.twitch.tv"));
  });

  it("returns 404 for /stream/:dj when the DJ is unknown and does not contact upstream", async () => {
    upstreamRequests.clear();
    const res = await fetch(`${baseUrl}/stream/not-a-real-dj`);
    assert.strictEqual(res.status, 404);
    assert.ok(
      !Array.from(upstreamRequests).some((url) => url.includes("not-a-real-dj")),
      "upstream should not be contacted for unknown DJs"
    );
  });

  it("returns 404 for an unknown deep link", async () => {
    const res = await fetch(`${baseUrl}/totally-unknown-dj`);
    assert.strictEqual(res.status, 404);
    const body = await res.json();
    assert.strictEqual(body.error, "Not found");
  });

  it("serves index.html for a known DJ deep link", async () => {
    const res = await fetch(`${baseUrl}/viciouscode`);
    assert.strictEqual(res.status, 200);
    const contentType = res.headers.get("content-type");
    assert.ok(contentType && contentType.includes("text/html"));
    const body = await res.text();
    assert.ok(body.includes("<html"));
    assert.ok(body.includes("STArchive Broadcast"));
  });

  it("returns 429 when the per-IP stream limit is exceeded", async () => {
    const knownDj = "viciouscode";
    const held = [];
    // Open the maximum number of streams allowed per IP.
    for (let i = 0; i < 2; i += 1) {
      const ctrl = new AbortController();
      const promise = fetch(`${baseUrl}/stream/${knownDj}`, { signal: ctrl.signal })
        .then((res) => ({ res, ctrl }))
        .catch((err) => ({ err, ctrl }));
      held.push({ promise, ctrl });
    }
    const opened = await Promise.all(held.map((h) => h.promise));
    for (const result of opened) {
      assert.ok(!result.err, `stream should open without error: ${result.err}`);
      assert.strictEqual(result.res.status, 200, "stream should return 200");
    }

    // The next request from the same IP must be rate limited.
    const blocked = await fetch(`${baseUrl}/stream/${knownDj}`);
    assert.strictEqual(blocked.status, 429);
    const retry = blocked.headers.get("retry-after");
    assert.ok(retry, "expected Retry-After header on 429");
  });

  it("returns 404 for an unknown path", async () => {
    const res = await fetch(`${baseUrl}/no-such-path`);
    assert.strictEqual(res.status, 404);
    const body = await res.json();
    assert.strictEqual(body.error, "Not found");
  });
});
