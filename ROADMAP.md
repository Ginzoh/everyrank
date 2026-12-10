# EveryRank — Improvement Roadmap

Prioritized backlog of technical debt, operational safeguards, and product improvements based on a v1 review of the codebase (`everyranks.win`).

---

## Phase 1 — Data Safety & Operations (Do First)

These protect user data and prevent slow disk exhaustion on the VPS.

### 1. Automated Off-VPS SQLite Backups
- **Why:** All lists, items, and results live in a single SQLite database inside the `everyrank_data` Docker volume on one VPS.
- **Plan:**
  - [x] Add a small backup script (`scripts/backup-db.sh`) that runs a safe online SQLite snapshot (`.backup` or `VACUUM INTO`) inside the container/volume without locking live writes.
  - [x] Compress and sync nightly snapshots off-VPS (e.g., Cloudflare R2, Backblaze B2, or `rclone`) with 14–30 day retention.
  - [x] Document restore steps in `README.md` and test one full restore.

### 2. Orphaned Upload Cleanup
- **Why:** Images uploaded in `/create` and abandoned, removed when editing/deleting a list, or uploaded via **Get Direct PNG Link** remain in `data/uploads/` indefinitely until hitting `MAX_UPLOADS_DIR_MB` (`500 MB`).
- **Plan:**
  - [x] When deleting a list (`DELETE /api/lists/[slug]`), clean up any `/api/uploads/*` files no longer referenced by any list or item.
  - [x] Add a lightweight cleanup script/endpoint (protected by `ADMIN_TOKEN`) to prune unreferenced files older than e.g. 14–30 days from `data/uploads/`.
  - [x] Optionally distinguish temporary PNG export uploads (TTL-based cleanup) from permanent list/item images.

### 3. CI Workflow (GitHub Actions)
- **Why:** Prevents regressions from reaching `main` or production deploys.
- **Plan:**
  - [x] Add `.github/workflows/ci.yml` running `yarn install --frozen-lockfile`, `yarn tsc --noEmit`, `yarn lint`, `yarn test`, and `yarn build` on push and pull requests.

---

## Phase 2 — High-Impact Product Features (Best User Value)

### 4. Community Aggregate Rankings ("Group Consensus")
- **Why:** Every completed ranking is already auto-saved in `ranking_results`. Showing a combined community ranking makes sharing links with friends far more rewarding.
- **Plan:**
  - [x] Add `GET /api/lists/[slug]/community` with normalized Borda scores, average ranks, and placement counts across saved `ranking_results`.
  - [x] Display **Community Ranking** on `/r/[slug]` after the first ranking and show personal comparisons on `/result/[id]` after two rankings.

### 5. Stronger Music Previews (Deezer Fallback / Provider)
- **Why:** iTunes Search occasionally omits 30-second `previewUrl`s depending on region and label licensing.
- **Plan:**
  - [x] Add a keyless **Deezer Search** importer for 30-second MP3 previews and album covers.
  - [x] Add unit tests mocking Deezer responses in `src/lib/__tests__/phase2.test.ts`.

### 6. Flexible PNG Export Lengths
- **Why:** A Top 15 card can leave out too many picks from lists with 30–100 items.
- **Plan:**
  - [x] Add a compact layout selector inside the PNG preview modal (`Top 10`, `Top 15`, `Top 30 (2-column)`).
  - [x] Re-render the canvas blob on demand when switching layout options.

---

## Phase 3 — Code Health & Maintainability

### 7. Split Large Client Components
- **Why:** `ListBuilder.tsx` (~830 lines), `VersusArena.tsx` (~750 lines), and `ApiImporterModal.tsx` (~700 lines) each manage multiple independent concerns, making changes harder to review and test.
- **Plan:**
  - [x] Extract `LineupPicker.tsx` and `ShortcutsModal.tsx` out of `src/components/VersusArena.tsx`.
  - [x] Extract `ItemEditorForm.tsx` and `BulkImportPanel.tsx` out of `src/components/ListBuilder.tsx`.
  - [x] Extract `UserAnimeBatchStep.tsx` out of `src/components/ApiImporterModal.tsx`.

### 8. Consolidate CSS Architecture
- **Why:** `src/app/globals.css` is ~1,900 lines of global CSS while Tailwind CSS v4 is installed in `package.json` but largely unused, creating occasional selector collisions (e.g., global `label`/`input` rules affecting custom controls).
- **Plan:**
  - [x] **Option A (Lean modular CSS):** Split `globals.css` into six stylesheets and replace unused Tailwind and its PostCSS plugin with an explicit browser reset. Remove the unused packages locally with `yarn remove tailwindcss @tailwindcss/postcss`.

### 9. API Integration & E2E Smoke Tests
- **Why:** The 95 existing unit tests cover ranking math, importers, and hardening helpers, but UI flows and full HTTP route chains aren't covered in automated tests yet.
- **Plan:**
  - [x] Add Vitest route integration tests with a temporary SQLite database and uploads directory covering list CRUD, edit and admin tokens, result submission and rename, community ranking, and upload validation and cleanup.
  - [x] Add a standalone HTTP smoke test in CI covering SSR pages, list creation, PNG cover generation, result submission and display, community consensus, and list deletion.

---

## Phase 4 — Scaling (Only Needed When Traffic Grows)

### 10. Server-Side Pagination & Search on Explore (`/`)
- **Why:** `src/app/page.tsx` currently loads public lists up front and filters client-side; once there are 50–100+ public rankers, paginated server queries will keep initial page loads fast.
- **Plan:**
  - [ ] Wire search, category filter, sort, and cursor/page pagination on `HomeClient.tsx` directly to `GET /api/lists`.

### 11. Persistent / Shared Rate Limiting (Multi-Instance Only)
- **Why:** `src/lib/rate-limit.ts` is in-memory per process (resets on container restart). Fine for a single VPS, only relevant if ever scaling horizontally across multiple containers/servers.
- **Plan:**
  - [ ] Swap backing store to Redis/Upstash if running more than one app replica.
