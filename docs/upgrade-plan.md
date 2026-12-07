# MR Capsules modern-web upgrade plan

Goal: nothing feels slow on any device, including 2 GB Android phones on 4G, and every
Modern Web Guidance (MWG) rule that applies to this app is implemented. The look of every
page stays exactly the same; only loading, behaviour and plumbing change.

Source of findings: the feature and wiring map (11 slow or broken wires) and MWG guides,
retrieved with `npx.cmd -y modern-web-guidance@latest retrieve "<id>"`.

## Done when

| Measure | Target |
| --- | --- |
| Lighthouse mobile, `/` `/app` `/docs` `/admin` (shell) | Performance >= 90, no failed best-practice audits that MWG covers |
| LCP / INP / CLS on a throttled mid-range phone | <= 2.5 s / <= 200 ms / < 0.1 |
| Any `/api/*` read from Indonesia (warm) | < 300 ms |
| Catalog refresh when nothing changed | no GitHub API walk; 304 or edge hit |
| Cover bytes per coverflow screen | < 300 KB |
| Repeat visit, offline-ish network | shell and opened modules load from the service worker |
| Every MWG guide listed below | applied, or written down here as not applicable with the reason |

## Hard constraints

- Same visual design: no colour, layout, font or copy changes, except what accessibility or MWG fallbacks require and that nobody can see.
- `api/` already holds the Vercel Hobby maximum of 12 functions. Never add a file there; extend an existing handler and add a route.
- The Supabase project is shared. Never touch `gitrouter_*`, `pmc_bbi_responses` or `archive_messages`.
- The repo is public: no secrets, keys or exploit details in tracked files.
- Content repo `MR-CAPSULES-CONTENT` is read over the GitHub API only, never cloned.
- Work lands on branch `feat/modern-web-upgrade` and goes through a PR. Merging to `main` (which deploys production) waits for the owner's yes.

## Wave 1: backend speed and broken wires (parallel, disjoint files)

| Owner | Files | Work | MWG guides |
| --- | --- | --- | --- |
| backend | `vercel.json`, `api/content.js`, `api/env.js` | Pin functions to `sin1`. Catalog: strong ETag from the tree SHA, `If-None-Match` -> 304, `Cache-Control: public, s-maxage=300, stale-while-revalidate=86400`, warm in-memory cache. `/api/config` and the uptime read get short edge caching. Add an authenticated `?type=uptime&scope=user` write that stores `user_stats` with the service role after verifying the caller's JWT. Long-lived `Cache-Control` for `/assets/*`, fonts and icons. | performance |
| telemetry | `telemetry.js` | Batch events into one beacon; flush on `visibilitychange` hidden and `pagehide`, never `unload` or `beforeunload`; count foreground time only; expose `window.Telemetry` as an alias of `CapsuleTracker` so the existing call works. | batch-analytics-events, full-session-analytics, calculate-total-foreground-time, detect-initial-visibility-state |
| app | `app.html` | `backgroundSync`: at most once per 5 minutes, conditional request with the stored ETag, `priority: 'low'`. Replace the `beforeunload` handler with `pagehide` and `visibilitychange` (keeps bfcache). Personal uptime goes through the new uptime endpoint. Automatic performance mode when `navigator.deviceMemory <= 2`, `hardwareConcurrency <= 4`, Save-Data or reduced motion. Break `buildCoverflow` and catalog rendering into chunks with `scheduler.yield()` (fallback `setTimeout`). Covers: width and height, `decoding="async"`, `loading="lazy"` except the centred cover, which gets `fetchpriority="high"`. Check `event.origin` and `event.source` on every `message` listener. Load supabase-js from a pinned version with `defer`. | break-up-long-tasks, optimize-image-priority, optimize-script-priority, deprioritize-background-fetches, defer-work-until-scroll-ends, validate-origins, efficient-background-processing |
| admin | `admin.html`, `admin.js`, `admin-styles.css` | Load CodeMirror on first use of the editor instead of 13 blocking tags. Pin supabase-js and `defer` the scripts. `content-visibility: auto` + `contain-intrinsic-size` on long tables, card grids, logs and kanban columns below the fold. Yield inside large renders (users, logs, file tree). | optimize-script-priority, conditional-async-dependencies, defer-rendering-heavy-content, break-up-long-tasks, interactions-in-complex-layouts |
| landing+docs | `index.html`, `docs.html`, `tokens.css`, `index-styles.css` | Correct `autocomplete`, `name`, `type` and `id` on the sign-in, sign-up and reset forms. Pin and `defer` supabase-js. `font-display: swap` and metric-matched fallbacks for OffBit; preload the one font used above the fold. `content-visibility` on the long docs sections. | autofill-sign-in-form, autofill-sign-up-form, forms, visually-stable-font-fallbacks, optimize-preload-priority, defer-rendering-heavy-content |
| database (lead) | Supabase migrations | `user_stats` RLS check; `activity_logs` 90-day retention with pg_cron plus a `(user_id, created_at)` index; prune OAuth clients that never got a token; rate-limit dynamic client registration in `api/authorize.js`. | (Postgres best practices) |

## Wave 1 status

Done in 6a9089c and fe0ed70: activity_logs indexes are live in the database. Waiting on the owner's yes, because both delete data: 90-day retention for activity_logs (1,629 rows are older), and pruning OAuth clients that never received a token (most of the 2,336 rows; they come from Claude.ai and ChatGPT re-registering on every connect).

## Wave 1b: file manager and mounted repo stay in sync (owner request)

Investigation, verified against the code and the live content repo:

1. Reads follow the Supabase mount config (`gitrouter_app_state`), but most writes use other targets:
   - `delete`, `delete_files`, `rename_file` and `rename_folder` in `api/admin.js` use the env repo and `heads/main`.
   - The client hard-codes repo names (`admin.js` around the upload and new-file code).
   - Every MCP content, cover and upload tool in `api/mcp.js` uses the env repo and `heads/main`.
2. Uploads over about 3.3 MB hit Vercel's 4.5 MB request limit. The UI then shows a JSON parse error, and the server's 10 MB check never runs.
3. Upload always ends with a success toast, because `adminAction` never throws and callers never check `.success`.
4. For files over 1 MB, the editor loads an error string, and Save commits that string over the real module.
5. New Folder appends `/.gitkeep` twice. In the live repo, `content/semester 3/3.3/.gitkeep/` is a real folder holding 10 modules.
6. Renaming can drop the `.html` extension, so the file stays in the file manager but vanishes from the app.
7. A stale cached sha turns re-uploads and editor saves into a hard 409, and the editor closes and loses the edits. Git Data writes have no retry when the ref moves.
8. The client aborts every request after 30 s while the server keeps going, so a commit can land after the UI said it failed.
9. `tree` swallows GitHub errors and reports an empty or partial list as "Repository loaded".
10. The Files view never refetches by itself, so GitHub web uploads and MCP uploads stay invisible until a manual refresh. A refresh right after a write can drop the just-written file (read-after-write lag).
11. Bulk delete skips selected folders. Rename and move can overwrite an existing file.
12. Write-path GETs fall back to the fallback repo on 404, so sha and existence checks can read the wrong repo.
13. MCP delete and rename report success without checking GitHub's responses. MCP validates paths but commits the raw, unnormalised one.
14. The catalog drops uppercase-extension covers and `.webp`/`.jpeg` covers that the file manager shows.

Fix contract (no new files under `api/`):

- **Mount resolution:** `api/admin.js` and `api/mcp.js` resolve `{owner, repo, branch}` once per request from the mount config. `body.repo` counts only if it is the primary or fallback repo. Every Git Data and Contents call uses that repo and branch; write paths never fall back to another repo.
- **`tree`:**
  - Request: `POST /api/admin {action:'tree', ref?}`.
  - Success response: `{success, tree, headSha, mountConfig, truncated}`.
  - On GitHub failure: `success:false` and the error.
  - With `ref`, it lists that exact commit.
- **`tree_head`:** `POST /api/admin {action:'tree_head'}` returns `{success, sha}`. It's a cheap poll the Files view runs every 30 s while visible and on focus, refetching the tree only when the sha changes. This makes uploads from GitHub, MCP or another admin appear on their own.
- **Write responses:** every write returns `{success:true, commitSha}`. The client then loads `tree` with `ref: commitSha`.
- **Write errors:** `{success:false, error, code}` with HTTP 409 (conflict or destination exists), 413 (too large) or 404.
- **Upload conflicts:** `upload` treats the client sha as advisory and overwrites with the current remote sha unless `overwrite:false` is sent. The editor sends `overwrite:false`; on 409 it stays open and offers reload or overwrite.
- **Chunked upload:** `upload_init`, `upload_chunk` (at most about 3 MB of base64 per request) and `upload_commit`, reusing the chunk-session approach `api/mcp.js` already uses. The client switches to chunks above 3 MB, shows per-file results ("3/5 uploaded; failed: …"), and parses non-JSON error bodies.
- **`download`:** handles files over 1 MB through `git/blobs/{sha}`. The editor keeps Save disabled until a load succeeds.
- **Folders:** `create_folder` takes a folder path and the server appends `.gitkeep` once. `.gitkeep` entries are hidden in the list. Bulk delete includes folder contents.
- **Renames:** `rename_file` keeps the extension when the new name has none, and returns 409 if the destination exists unless `overwrite:true`.
- **Retries:** one shared Git Data commit helper retries on a moved ref (non-fast-forward).
- **Client timeout:** scales with payload size. After a timeout, check `tree_head` before declaring failure.
- **CDN purge:** after any write, purge jsDelivr for the written paths.
- **Catalog:** `api/content.js` matches extensions case-insensitively and includes `.webp` and `.jpeg` covers.
- **Not done automatically:** moving the 10 modules out of `content/semester 3/3.3/.gitkeep/` changes their paths, and with them each module's saved progress. The owner decides.

## Wave 2: multi-page navigation (after wave 1 merges into the branch)

- Every page opts in to cross-document view transitions inside `prefers-reduced-motion: no-preference`, with the same shared stylesheet so the look is unchanged. Wait for critical state before the snapshot (`consistent-cross-document-transitions`).
- Speculation rules with `moderate` prefetch on all pages. Exclude `/api/*`, `/authorize`, `/token`, `/register` and anything marked `.no-prefetch`.
- Admin views become real URLs: `/admin` (dashboard), `/admin/files`, `/admin/users`, `/admin/tasks`, `/admin/keys`, `/admin/docs`. They are served by the same `admin.html` through routes. The sidebar uses real links, the initial view comes from `location.pathname`, and `admin-workflow.js` loads only on `/admin/tasks`.
- The module viewer gets its own URL, `/app/view?m=<path>`, so back, bfcache and prefetch work. Settings stays a modal.
- `build.js` minifies JS and CSS with esbuild and stamps a build hash on local asset URLs for long-lived caching.

Guides: cross-document-transitions, consistent-cross-document-transitions, directional-navigation-transitions, improve-next-page-load-performance, performance (bfcache section).

## Wave 3: images, offline and rendering

- Cover thumbnails through Vercel image optimisation (`images` in `vercel.json` with a remote pattern for the content repo). Request 384 and 768 px widths, so AVIF or WebP is negotiated automatically.
- Service worker `sw.js`: network-first for HTML, cache-first for versioned assets and covers, stale-while-revalidate for the catalog, cache modules after the first open. Never cache `/api/*` writes, auth or admin data.
- `content-visibility` on the app's flat grid mode; batch DOM writes in the coverflow animation loop.

Guides: optimize-image-priority, deliver-optimized-decorative-images, performance (service worker section), defer-rendering-heavy-content, schedule-tasks-by-priority.

## Baseline (production, Lighthouse mobile, 2026-12-07)

| Page | Perf | FCP | LCP | TBT | CLS |
| --- | --- | --- | --- | --- | --- |
| `/` | 47 | 3.4 s | 3.5 s | 13,840 ms | 0.005 |
| `/app` (signed out) | 44 | 3.5 s | 5.0 s | 6,530 ms | 0.024 |
| `/docs` | 57 | 1.3 s | 2.6 s | 3,830 ms | 0.178 |
| `/admin` (signed out) | 34 | 3.6 s | 5.9 s | 15,370 ms | 0.053 |

The main thread, not the network, is the bottleneck:

- `/`: 12 s "Other" plus 5.5 s style and layout.
- `/admin`: 23 s style and layout.

Prime suspects:

- `index-styles.css`:
  - A full-screen fixed `.noise` layer: a runtime SVG `feTurbulence` data-URI with `mix-blend-mode: multiply`, re-animated every 0.4 s.
  - A whole-stage `flicker` opacity animation.
  - Glitch pseudo-element animations and `.glitch-text` running at 0.2 s, infinitely.
- `admin-styles.css`: 4,300 lines with backdrop-filter blur.
- The hidden docs iframe loads at admin startup.

Next step: profile with Chrome traces (Lighthouse `--save-assets`), A/B every fix on a scratch copy, and keep only the fixes that measurably help without changing the look. One example is a pre-rendered noise tile that looks the same in place of runtime `feTurbulence`.

## Wave 4: measure and repeat until nothing is slow

1. Build, then serve locally and on the PR preview.
2. Run Lighthouse (mobile) for every page and time every API read.
3. Each miss against "Done when" becomes a fix task; run another build wave; repeat until two passes find nothing.

Measuring signed-in flows (catalog, CBT, admin data) needs the owner's account; those are listed for manual checking.

## Not applicable (with reason)

- On-device AI, passkeys, WebMCP, canvas/WebGL, carousel restyling and motion restyling: these would add features or change the look. Out of scope for this upgrade.
