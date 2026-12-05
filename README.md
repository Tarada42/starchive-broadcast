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

## Hosting

The stack runs with `network_mode: host` behind the host-level Traefik, mirroring the existing webapp container. It listens on **port 8090** (`PORT` env), because 8080 is the current webapp and 8081 its admin listener.

Traefik routes `play.streambox.space` to `127.0.0.1:8090` by way of the container labels; there are no published ports.

Check the port is free on the host before first start:

```bash
ss -ltnp | grep -E ':(8080|8081|8090)\b'
```

If the host firewall does not already restrict 8080/8081 to Traefik, it must do the same for 8090 — with host networking there is no docker-proxy in front of the port.
