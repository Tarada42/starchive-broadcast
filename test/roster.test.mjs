import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import { app } from "../server.mjs";

let server;
let baseUrl;

describe("STArchive Broadcast server", () => {
  before(() => {
    return new Promise((resolve, reject) => {
      server = app.listen(0, (err) => {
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

  after(() => {
    return new Promise((resolve) => server.close(resolve));
  });

  it("returns ok from /healthz", async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.status, "ok");
    assert.ok(typeof body.uptime === "number" && body.uptime >= 0);
    assert.ok(typeof body.version === "string" && body.version.length > 0);
  });

  it("returns three roster entries with expected keys", async () => {
    const res = await fetch(`${baseUrl}/api/roster`);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body));
    assert.strictEqual(body.length, 3);

    const expectedKeys = ["id", "name", "avatar", "twitch", "genre", "followers"];
    for (const entry of body) {
      for (const key of expectedKeys) {
        assert.ok(key in entry, `expected key ${key} in entry ${JSON.stringify(entry)}`);
      }
    }
  });

  it("returns 404 for an unknown path", async () => {
    const res = await fetch(`${baseUrl}/no-such-path`);
    assert.strictEqual(res.status, 404);
    const body = await res.json();
    assert.strictEqual(body.error, "Not found");
  });

  it("sets CSP header containing Twitch frame-src", async () => {
    const res = await fetch(`${baseUrl}/healthz`);
    const csp = res.headers.get("content-security-policy");
    assert.ok(csp.includes("frame-src https://www.twitch.tv"));
  });
});
