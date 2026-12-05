# STArchive Broadcast

A streaming-style front end for the STArchive community radio/DJ site. This repository currently contains the P0 skeleton: a working Express server, placeholder page, container files, health check, tests, and CI configuration.

## Run locally

```bash
cd /opt/data/projects/starchive-broadcast
npm ci
npm start
```

The server listens on the port defined by the `PORT` environment variable (default `8080`).

## Test

```bash
npm test
```

Tests use the built-in `node:test` runner and assert against the live server on an ephemeral port.

## Endpoints

- `GET /healthz` — JSON health status.
- `GET /api/roster` — JSON array of placeholder DJ entries.
- Static files served from `public/`.

## What is not yet built

- Real Twitch embed and chat integration.
- Live schedule, archives, and search.
- Production database and DJ roster management.
- Design polish and branding.

These will be added in later milestones.
