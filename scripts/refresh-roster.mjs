#!/usr/bin/env node
/**
 * Refresh data/djs.json from the production profile API.
 *
 * Each DJ id resolves to https://webapp.streambox.space/api/dj-profile?dj=<id>,
 * which returns the Twitch display name, bio, avatar and socials. The script
 * merges those into the roster and keeps the existing values when a field is
 * missing, so a partial outage never blanks the file.
 *
 * Usage: node scripts/refresh-roster.mjs [--concurrency 4] [--timeout 8000]
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA = join(ROOT, "data", "djs.json");
const API = process.env.PROFILE_API || "https://webapp.streambox.space/api/dj-profile";
const ARTISTS_API = process.env.ARTISTS_API || "https://webapp.streambox.space/api/artists";

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const CONCURRENCY = Number(arg("--concurrency", 4));
const TIMEOUT_MS = Number(arg("--timeout", 8000));

const twitchLogin = (url) => {
  if (!url) return null;
  const m = String(url).match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  return m ? m[1].toLowerCase() : null;
};

async function fetchProfile(id) {
  const res = await fetch(`${API}?dj=${encodeURIComponent(id)}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchArtists() {
  const res = await fetch(ARTISTS_API, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list = await res.json();
  return Array.isArray(list) ? list : [];
}

async function main() {
  const roster = JSON.parse(await readFile(DATA, "utf8"));
  const failures = [];
  let updated = 0;
  let added = 0;
  let cursor = 0;

  // Pick up DJs that exist in the archive but not in our roster yet. Existing
  // entries are never pruned: a DJ missing from the archive list for a day
  // should not vanish from the page.
  try {
    const artists = await fetchArtists();
    const have = new Set(roster.map((e) => e.id));
    for (const a of artists) {
      const id = a && (a.id || a.login);
      if (!id || have.has(id)) continue;
      roster.push({
        id,
        name: a.displayName || a.name || id,
        avatar: a.avatar || a.thumb || null,
        twitch: String(id).toLowerCase(),
        genre: null,
        followers: null,
        bio: null,
      });
      have.add(id);
      added += 1;
    }
  } catch (err) {
    failures.push({ id: "(artists list)", error: err.message });
  }

  const worker = async () => {
    while (cursor < roster.length) {
      const index = cursor++;
      const entry = roster[index];
      try {
        const p = await fetchProfile(entry.id);
        const profile = p.profile || {};
        const socials = p.socials || {};
        entry.name = profile.displayName || entry.name || entry.id;
        entry.avatar = profile.avatar || entry.avatar;
        entry.bio = typeof p.bio === "string" ? p.bio : entry.bio || null;
        entry.twitch = twitchLogin(socials.twitch) || entry.twitch || entry.id;
        updated += 1;
      } catch (err) {
        failures.push({ id: entry.id, error: err.message });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, CONCURRENCY) }, worker));

  roster.sort((a, b) => a.id.localeCompare(b.id));
  await writeFile(DATA, JSON.stringify(roster, null, 1) + "\n", "utf8");

  console.log(`updated ${updated}/${roster.length} entries` + (added ? `, added ${added}` : ""));
  if (failures.length) {
    console.log(`failed ${failures.length}:`);
    for (const f of failures) console.log(`  ${f.id}: ${f.error}`);
  }
  process.exitCode = failures.length > roster.length / 4 ? 1 : 0;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
