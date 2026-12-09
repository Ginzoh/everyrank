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
  - [ ] Add `GET /api/lists/[slug]/community` computing aggregated scores across saved `ranking_results` (e.g., normalized Borda count / average rank + win count + total plays, requiring a minimum threshold like 2+ plays).
  - [ ] Display a **Community Ranking** tab or section on `/r/[slug]` and `/result/[id]` so players can compare their personal `#1..#N` against the group average.

### 5. Stronger Music Previews (Deezer Fallback / Provider)
- **Why:** iTunes Search occasionally omits 30-second `previewUrl`s depending on region and label licensing.
- **Plan:**
  - [ ] Add a keyless **Deezer Search** importer (or fallback inside `src/lib/importers/itunes.ts`) using `https://api.deezer.com/search` for reliable global 30s MP3 previews + album covers.
  - [ ] Add unit tests mocking Deezer responses in `src/lib/importers/__tests__/`.

### 6. Flexible PNG Export Lengths
- **Why:** `src/lib/export-card.ts` currently caps cards at Top 15 (`+X more ranked`). Users with 30–100 item lists often want to share a Top 25 or Top 30 card.
- **Plan:**
  - [ ] Add a compact layout selector inside the PNG preview modal (`Top 10`, `Top 15`, `Top 30 (2-column)`).
  - [ ] Re-render the canvas blob on demand when switching layout options.

---

## Phase 3 — Code Health & Maintainability

### 7. Split Large Client Components
- **Why:** `ListBuilder.tsx` (~830 lines), `VersusArena.tsx` (~750 lines), and `ApiImporterModal.tsx` (~700 lines) each manage multiple independent concerns, making changes harder to review and test.
- **Plan:**
  - [ ] Extract `LineupPicker.tsx` and `ShortcutsModal.tsx` out of `src/components/VersusArena.tsx`.
  - [ ] Extract `ItemEditorForm.tsx` and `BulkImportPanel.tsx` out of `src/components/ListBuilder.tsx`.
  - [ ] Extract `UserAnimeBatchStep.tsx` out of `src/components/ApiImporterModal.tsx`.

### 8. Consolidate CSS Architecture
- **Why:** `src/app/globals.css` is ~1,900 lines of global CSS while Tailwind CSS v4 is installed in `package.json` but largely unused, creating occasional selector collisions (e.g., global `label`/`input` rules affecting custom controls).
- **Plan:**
  - [ ] Decide between:
    - **Option A (Lean CSS Modules):** Remove unused `tailwindcss` / `@tailwindcss/postcss` and split `globals.css` into scoped `*.module.css` files per feature/component.
    - **Option B (Tailwind-first):** Keep only CSS custom properties/tokens in `globals.css` and gradually move component styling to Tailwind utilities.

### 9. API Integration & E2E Smoke Tests
- **Why:** The 95 existing unit tests cover ranking math, importers, and hardening helpers, but UI flows and full HTTP route chains aren't covered in automated tests yet.
- **Plan:**
  - [ ] Add Vitest route integration tests using an in-memory SQLite DB (`file::memory:`) covering list CRUD, edit tokens, admin delete, results auto-save + rename, and upload validation.
  - [ ] Add a minimal Playwright E2E smoke test (create list -> complete ranking -> view result -> export PNG).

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
