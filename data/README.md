# data/djs.json

This file is generated from production read-only data.

Fields:

- `id`: artist identifier, taken from the keys of `avatars.json` in the production webapp copy.
- `name`: derived from the `id` by replacing underscores and hyphens with spaces and title-casing the result.
- `avatar`: thumbnail URL from `avatars.json` in the production webapp copy.
- `twitch`: Twitch login from `twitch-map.json` if present; may be `null` when no mapping exists.
- `genre`: reserved for real genre data; currently `null`.
- `followers`: reserved for real follower counts; currently `null`.

The `twitch` field may be `null` for DJs who do not have a known Twitch mapping.

## Refreshing

```bash
node scripts/refresh-roster.mjs            # all ids, 4 at a time, 8 s timeout each
node scripts/refresh-roster.mjs --concurrency 2
```

The script reads `https://webapp.streambox.space/api/dj-profile?dj=<id>` and merges
`displayName`, `avatar`, `bio` and the Twitch login into this file. Missing fields
keep their previous values, so a partial outage never blanks the roster. It exits
non-zero if more than a quarter of the ids fail.

`twitch` defaults to the DJ id: every one of the 76 ids was verified against
Twitch's own chat embed (the "Welcome to <login>'s chat room" line). Re-check any
new DJ before adding them.
