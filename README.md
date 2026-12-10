# EveryRank

Rank anything from **#1 to #N** through fast, head-to-head matchups using minimal-comparison algorithms—with built-in API importers (Anime, Music, Games), playable media previews, instant shareable links, dark-first UI, and PNG result card exports.

## Features

- **Minimal-Comparison Ranking Engine (`src/lib/ranking/`)**
  - **Optimal Exact (`ford_johnson`)**: True Ford–Johnson (Merge-Insertion) sort with Jacobsthal binary insertion, staying strictly within the theoretical worst-case bound $F(n) = \sum_{k=1}^{n} \lceil \log_2(3k/4) \rceil$.
  - **Allow Ties (`merge_ties`)**: Tie-aware bottom-up merge sort with equivalence groups and competition ranking (`1, 2, 2, 4`).
  - **Quick Top-K (`top_k`)**: Optimal binary tournament tree selection to extract your exact Top K from large lists in far fewer clicks.
  - Full **Undo** history, deterministic seeded shuffling, live progress estimates, and automatic `localStorage` resume.
- **Modular API Importer System (`src/lib/importers/`)**
  - **AniList Characters** (Anime & Manga characters with role filters: Main, Supporting, All).
  - **AniList OP/ED & My AniList** (Import anime openings/endings with playable MP3 previews via AnisongDB, or load any public AniList user's lists and batch-fetch openings/endings).
  - **iTunes Search** (Artists, Albums, and Songs with high-res artwork + 30s audio previews).
  - **Deezer** searches artists, albums, and songs with album artwork and 30-second MP3 previews when available. No API key is required.
  - **PokéAPI** (Import by Generation 1–9 or Pokémon Type).
  - **Games** searches Steam and Wikipedia, with ready-to-browse presets for series such as Final Fantasy, Zelda, and Metroid.
  - **Game Characters** imports characters, bosses, factions, and other categories from 21 curated game wikis. Search by game name or enter a supported wiki domain such as `terraria.wiki.gg`.
  - **Movies & TV Shows** imports titles from TVmaze, iTunes, and Wikipedia, with presets for studios and franchises including Studio Ghibli, Pixar, and Star Wars.
  - **Movie & TV Characters** imports TVmaze casts and episodes and characters from curated franchise wikis.
  - Add a new source by implementing `ImporterPlugin` in `src/lib/importers/` and registering it in `src/lib/importers/index.ts`.
- **Rich Media & Sharing**
  - Supports uploaded images (`/api/upload` with magic-byte validation), external image URLs, direct audio previews, YouTube/Spotify/SoundCloud embeds, and bulk text/JSON import.
  - No login required: creating a list generates a clean shareable link (`/r/[slug]`) plus a secret edit token (`/edit/[slug]?token=...`).
  - Shareable results (`/result/[id]`) with Top-3 Podium, OpenGraph metadata, copy-as-text, and high-DPI PNG card download.
- **Dark-First + Light Mode**
  - Deep obsidian dark theme by default with instant Light mode toggle and full keyboard shortcuts (`←`/`A`, `→`/`D`, `↓`/`S`, `Z`).

## Quick Start (Local Development)

```bash
yarn
yarn dev
```

Open [http://localhost:3000](http://localhost:3000). On first boot, SQLite (`./data/everyrank.db`) is automatically initialized and seeded with starter lists.

### Optional IGDB integration

The Steam, Wikipedia, and game wiki importers work without API credentials. To add IGDB v4 game, franchise, collection, and character results, register an app in the [Twitch Developer Console](https://dev.twitch.tv/console/apps) and set both server-side variables in `.env`:

```dotenv
IGDB_CLIENT_ID=
IGDB_CLIENT_SECRET=
```

Restart EveryRank after setting the credentials. Docker Compose passes both variables from `.env` to the server.

### Optional TMDB integration

Set either server-side variable in `.env` to add TMDB movie and TV searches, top-rated titles, movie collections, and cast results. The read access token takes precedence when both variables are set.

```dotenv
TMDB_API_KEY=
TMDB_READ_ACCESS_TOKEN=
```

Restart EveryRank after changing the credentials. Docker Compose passes both variables from `.env` to the server. TVmaze, iTunes, Wikipedia, and the franchise wikis work without TMDB credentials.

### Running Tests & Checks

```bash
yarn test         # Vitest suite (ranking engine & importer verification)
yarn lint         # ESLint
yarn build        # Production Next.js build
```

## VPS Deployment (Docker)

Docker Compose stores the SQLite database, uploaded images, and generated result-signing secret in the `everyrank_data` named volume mounted at `/app/data`. Docker initializes a fresh volume with the ownership set by the image for the `nextjs` user (UID 1001).

### Standalone Docker

```bash
cp .env.example .env
docker compose up -d --build
```

EveryRank listens on `127.0.0.1:3000` on the VPS by default. For a public deployment with your own reverse proxy, point it at that address and have it replace incoming `X-Forwarded-For` and `X-Real-IP` headers with the client IP. Set `NEXT_PUBLIC_SITE_URL` in `.env` if you want to specify the canonical public URL for social previews. The upload quota is designed for one EveryRank server process.

### Shared rate limiting

EveryRank uses in-memory rate limits by default. To share rate limits across replicas, set the same Upstash Redis REST URL and write-capable token in each replica's `.env`. Docker Compose passes both variables to the server.

```dotenv
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
```

If Upstash times out or returns an error, the server logs a warning and uses its local in-memory limiter for that request.

### Automatic HTTPS with Caddy

Point `everyrank.yourdomain.com` at the VPS in DNS and open inbound TCP ports 80 and 443. Start the optional Caddy profile with your hostname.

```bash
DOMAIN=everyrank.yourdomain.com docker compose --profile caddy up -d --build
```

Set `DOMAIN` in `.env` to use the same hostname on subsequent runs. Caddy handles certificates and forwards client IPs to EveryRank.

### Delete a spam list

Generate a server-only token with `openssl rand -hex 32`, set it as `ADMIN_TOKEN` in `.env`, and rerun your Compose startup command to apply it. Replace `LIST_SLUG` with the slug from the list's `/r/LIST_SLUG` URL.

```bash
curl -X DELETE -H "x-admin-token: YOUR_ADMIN_TOKEN" \
  https://everyrank.yourdomain.com/api/lists/LIST_SLUG
```

### Back up SQLite and uploads

Run the backup on the VPS after rebuilding the application image with the snapshot script. SQLite is snapshotted while EveryRank stays online, including committed writes in the WAL. The archive also includes uploads and the generated result-signing secret when present. Uploads are copied separately and may change while the backup is running.

```bash
bash scripts/backup-db.sh
RCLONE_REMOTE=r2:everyrank-backups bash scripts/backup-db.sh
```

The backup defaults to container `everyrank`, directory `/var/backups/everyrank`, and 14 days of local retention. Override these with `CONTAINER_NAME`, `BACKUP_DIR`, and `RETENTION_DAYS`. For off-VPS copies, install and configure `rclone` for the user running the backup, then set `RCLONE_REMOTE`. Configure retention separately on the remote. Keep both copies private. If you set `RESULT_TOKEN_SECRET` in `.env`, store it securely with your deployment configuration.

For nightly backups at 03:00 VPS time, add this to the crontab of a user who can access Docker and write to the backup directory. Adjust the script path and remote for your deployment.

```cron
0 3 * * * RCLONE_REMOTE=r2:everyrank-backups /bin/bash /opt/everyrank/scripts/backup-db.sh
```

### Restore a backup

Restore replaces the database and upload directory, so take a fresh backup first if you need the current data. Use a trusted archive and run on the Docker host. The script finds the named volume mounted by the existing container, stops the app, restores the files and ownership, clears stale SQLite WAL and SHM files, and restarts the app. Set `CONTAINER_NAME` if your container has a different name.

```bash
bash scripts/restore-db.sh /var/backups/everyrank/everyrank-20261209T030000Z.tar.gz
```

After restoration, open a saved list and its uploaded images to check that both were recovered.

### Clean up orphaned uploads

With `ADMIN_TOKEN` configured as above and exported in your shell, preview the sweep with `dryRun=1`, then run it live. The JSON summary reports the files and bytes the sweep would remove or did remove.

```bash
curl -fsS -X POST -H "x-admin-token: $ADMIN_TOKEN" \
  'https://everyrank.yourdomain.com/api/admin/cleanup-uploads?dryRun=1'
curl -fsS -X POST -H "x-admin-token: $ADMIN_TOKEN" \
  'https://everyrank.yourdomain.com/api/admin/cleanup-uploads'
```

The default sweep removes unreferenced uploads aged at least 24 hours and unreferenced `export-` uploads aged at least 30 days. Older PNG links created before export tagging use the 24-hour cutoff. Set `maxAgeHours` (0–8760) and `exportMaxAgeDays` (0–3650) in the query string or a JSON body to change the thresholds.

### Migrate a legacy bind mount

If you're upgrading from the old `./data` bind mount, stop the existing deployment and copy its data into the named volume before starting EveryRank with the new Compose file.

```bash
docker compose stop everyrank
docker compose build everyrank
docker compose run --rm --no-deps --user 0 -v "$PWD/data:/old-data:ro" everyrank \
  sh -c 'cp -a /old-data/. /app/data/ && chown -R 1001:1001 /app/data'
```
