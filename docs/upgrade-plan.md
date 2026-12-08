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
- **Not done automatically:** moving the 10 modules out of `.gitkeep/` (see the end of this list).

### Wave 1b wire contract (exact; every builder follows this)

All requests are `POST /api/admin` with a JSON body and `Authorization: Bearer <session>`.

Error shape for every action: HTTP 4xx/5xx with `{success:false, error:<human text>, code}`.
`code` is one of `conflict` (409), `exists` (409), `too_large` (413), `not_found` (404), `bad_request` (400), `forbidden` (403), `github_error` (502).

Mount resolution (server, once per request):

- `mount = {owner, primary, fallback, branch}` from `gitrouter_app_state` id `repo_mount_config` (read only). Use env/defaults when the row is missing.
- `body.repo` is honoured only if it equals `primary` or `fallback`; otherwise the target is `primary`.
- Write paths never retry a GET against another repo.

Actions:

| Action | Request | Success response |
| --- | --- | --- |
| `tree` | `{mount?, ref?, refRepo?}` | `{success, tree, headSha, heads:{[repo]:sha}, mount, mountConfig, truncated}`. `ref` pins `refRepo` (default primary) to that commit; other repos use the branch head. Any GitHub failure gives `success:false`, `code:'github_error'`. |
| `tree_head` | `{mount?}` | `{success, sha}`. `sha` is a token that changes when any mounted repo's branch head changes (heads joined with `:`). |
| `download` | `{path, repo?}` | `{success, content, contentBase64, sha, repo, size}`. Files over 1 MB come through `git/blobs/{sha}`. Missing file: 404 `not_found`. |
| `upload` / `create_file` | `{path, contentBase64, repo?, sha?, overwrite?}` | `{success, path, sha:<blob sha>, commitSha, repo}`. `overwrite` defaults to `true`: the remote sha is used and the client sha is advisory. With `overwrite:false` and a `sha` that differs from the remote, the result is 409 `conflict`. With `overwrite:false`, no `sha` and an existing file, the result is 409 `exists`. Over 10 MB: 413 `too_large`. |
| `create_folder` | `{path:<folder path>, repo?}` | `{success, path:<folder>/.gitkeep, commitSha, repo}`. The server strips any trailing `/` and `/.gitkeep` before appending `/.gitkeep` once. |
| `upload_init` | `{path, totalChunks, totalBytes, repo?}` | `{success, uploadId, path, repo, maxChunkBase64: 3000000}`. Validates the path, the size (25 MB max) and the permission. |
| `upload_chunk` | `{uploadId, index (1-based), chunkBase64, repo?}` | `{success, index, blobSha}`. The chunk is stored as a GitHub blob in the target repo. A chunk over 3,000,000 base64 chars gives 413. |
| `upload_commit` | `{uploadId, path, chunkShas:[...], repo?, overwrite?, sha?}` | Same as `upload`. The server reads each chunk blob, concatenates the bytes, writes one blob and commits it. |
| `delete` | `{path, repo?}` | `{success, commitSha, repo}`. Missing file: 404. |
| `delete_files` | `{files:[{path}], folders?:[path], repo?}` | `{success, commitSha, deleted:<count>, repo}`. Every blob under each folder in `folders` is deleted too. |
| `rename_file` | `{path, newPath, repo?, overwrite?}` | `{success, oldPath, newPath, commitSha, repo}`. When the new name has no extension, the old one is kept. An existing destination gives 409 `exists` unless `overwrite:true`. |
| `rename_folder` | `{oldPath, newPath, repo?, overwrite?}` | `{success, commitSha, moved, repo}`. A destination that already has files gives 409 `exists` unless `overwrite:true`. |

Every write goes through one helper, `commitChanges(repo, treeItems, message)`. It reads `heads/<branch>`, builds the tree and commit, then PATCHes the ref with `force:false`. When the ref moved (HTTP 422), it retries up to 3 times from a fresh head. It returns `commitSha`. After a successful write, the server purges jsDelivr for each written path, at most 20 (`https://purge.jsdelivr.net/gh/<owner>/<repo>@<branch>/<path>`, 3 s timeout, errors ignored).

Client rules (`admin.js`, `admin-workflow.js`):

- Parse every response as text first and then as JSON. A non-JSON body becomes `HTTP <status>: <first 200 chars>`; 413 says the file is too large for one request.
- The timeout is 30 s plus 10 s per MB sent. After a timeout on a write, call `tree_head`; if it changed, reload and report "may have saved, check the list" instead of failure.
- Files up to 2 MB go in one `upload`. Larger files go in 2 MB slices through `upload_init`, `upload_chunk` and `upload_commit`. The summary toast reads "3/5 uploaded; failed: a.pdf (too large), …", and is a success toast only when every file succeeded.
- After a successful write, call `tree` with `{ref: commitSha, refRepo: repo}`.
- The Files view polls `tree_head` every 30 s while the page is visible and the Files view is active, and also on focus. When the token changes, it reloads and keeps the current folder.
- `.gitkeep` entries are hidden. Folders still show because their path prefix exists.
- The editor keeps Save disabled until a load succeeds, then saves with `overwrite:false` and the loaded `sha`. On 409 it stays open and offers Reload (discarding the edits, after a confirm) or Overwrite (resending with `overwrite:true`).
- Bulk delete sends selected folders in `folders`.
- No client code hard-codes a repo name for writes. It sends the item's `_repo`, or nothing to mean primary.

MCP (`api/mcp.js`): the content, cover and upload tools resolve the mount in the same way. They commit the normalised path, check every GitHub response (a failure throws, never reports success), use the same moved-ref retry and the jsDelivr purge, and return `commitSha`. Codebase tools keep targeting the code repo.

Catalog (`api/content.js`): extensions match case-insensitively. Covers are `.png .jpg .jpeg .gif .webp .avif`; modules are `.html` and `.htm`.

Not done automatically: moving the 10 modules out of `content/semester 3/3.3/.gitkeep/` changes their paths, and with them each module's saved progress. The owner decides.

### Wave 1b status

Built by four haiku builders, each checked by a sonnet reviewer, then checked once more across all files against the contract above.
- The reviewers fixed:
  - the `heads` order versus the `tree_head` token;
  - `tree_head` not sending `mount`;
  - ALL-mode writes into a fallback-only folder landing in the primary;
  - the mount read running on every non-file request;
  - the review-panel save overwriting newer remote versions;
  - the docs tools hard-coding `main`.
- Chunk storage: chunks are temporary GitHub blobs, not base64 rows in `activity_logs`, so the server stays stateless and the logs table does not grow. Abandoned chunk blobs are unreferenced and GitHub garbage-collects them.
- The superadmin address no longer has a default in code. `api/admin.js`, `api/mcp.js`, `api/contributions.js`, `api/divisions.js` and `api/tasks.js` read only `SUPERADMIN_EMAIL`, and when it is unset nobody is superadmin; admins in `user_roles` are unaffected. **Before merging: set `SUPERADMIN_EMAIL` in Vercel for Production and Preview.**
- A fake GitHub, Supabase and jsDelivr exercised the `api/admin.js` file actions end to end, and all 24 checks passed:
  - tree and tree_head agreement;
  - pinned read-after-write;
  - conflict and exists codes;
  - a single `.gitkeep`;
  - extension-keeping rename;
  - moved-ref retry;
  - a 5 MB chunked upload and a byte-exact download;
  - the 413 chunk limit;
  - folder bulk delete;
  - fallback-repo writes;
  - the repo whitelist;
  - traversal rejection.
- Needs a signed-in test on the preview:
  - upload above 2 MB;
  - an editor conflict;
  - rename without an extension;
  - deleting a folder;
  - an MCP upload showing up in Files within 30 s.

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

### Profiling, 2026-12-07 (cloud, benchmarkIndex about 1,800, Lighthouse mobile defaults)

| Page | Perf | FCP | LCP | TBT | CLS |
| --- | --- | --- | --- | --- | --- |
| `/` | 98 | 2.0 s | 2.0 s | 10 ms | 0 |
| `/app` (redirects to `/?auth=required`) | 99 | 1.3 s | 2.1 s | 60 ms | 0 |
| `/docs` | 100 | 1.2 s | 1.2 s | 0 ms | 0 |
| `/admin` (signed out) | 95 | 2.2 s | 2.5 s | 20 ms | 0 |

The 13.8 s and 15.4 s TBT baseline above was CPU contention: it was measured on the owner's computer while five agents ran. Lighthouse throttles relative to the host, so a busy host inflates TBT. The table above is the trustworthy baseline.

Idle cost: main-thread time per second, page idle after load, 6x CPU slowdown.
- `/` and `/app`: 125-190 ms/s, of which 33-54 ms/s is style recalculation.
- `/docs`: 60 ms/s. `/admin`: 87 ms/s.

A/B with injected CSS:
- Stopping every CSS animation gives 54 ms/s and 0 style.
- On the signed-out page, the infinite loops are the noise shift and the floating logo.
- Turning off the noise or the flicker alone was within noise.
- Headless composites in software, so on a real GPU these transform loops are cheaper. The full-screen `mix-blend-mode` grain still costs fill rate on weak GPUs.

Kept fix:
- `html.perf-lite` is set before first paint by an inline head script on `/` and `/app`, with the same rule as the app's performance mode (the user's saved choice wins). `prefers-reduced-motion: reduce` does the same.
- Both stop the infinite decorative loops: noise shift, flicker, glitch, logo float and glitch text. Nothing is hidden.
- Measured at 6x: 157-192 drops to 66-82 ms/s, and style recalculation drops to 0.
- Rest-frame screenshots are pixel-identical in default and lite. Default devices are unchanged.

Changed rule: automatic performance mode used `hardwareConcurrency <= 4`. Safari on iPhone reports 4, so every iPhone lost the animated covers. It is now `<= 2`, together with `deviceMemory <= 2`, Save-Data and reduced motion.

Not kept: a pre-rendered noise tile in place of `feTurbulence`. The SVG rasterises once per tile, and no win was measurable.

## Wave 4: measure and repeat until nothing is slow

1. Build, then serve locally and on the PR preview.
2. Run Lighthouse (mobile) for every page and time every API read.
3. Each miss against "Done when" becomes a fix task; run another build wave; repeat until two passes find nothing.

Measuring signed-in flows (catalog, CBT, admin data) needs the owner's account; those are listed for manual checking.

## Not applicable (with reason)

- On-device AI, passkeys, WebMCP, canvas/WebGL, carousel restyling and motion restyling: these would add features or change the look. Out of scope for this upgrade.

## Wave 2/3 status, 2026-12-07

- 7c0e307: cross-document view transitions (reduced-motion safe), speculation-rules prefetch on all 4 pages (API, OAuth and logout excluded), clean URLs.
- 58f5641: build.js minifies public JS/CSS with esbuild (top-level names kept; sw.js and data.js skipped; best-effort). 588,547 -> 407,759 bytes (-31%).
- Service worker (`sw.js`, cache `mrc-v1`): network-first HTML (4 s, navigation preload, /admin never stored); same-origin JS/CSS network-first (the ?v= numbers are not reliably bumped); images and fonts stale-while-revalidate; versioned CDN libraries cache-first; module content network-first (6 s); covers cache-first with an 80-entry cap. API, OAuth, logout, Supabase and Range requests pass straight through. `sw.js` is served `no-cache`. Verified with Playwright: page controlled after reload and renders offline; /api stays network-only.
  - Kill switch: ship a sw.js that deletes all caches and calls `registration.unregister()`.
  - Bump VERSION to a name that does not start with the old one (activate deletes caches by prefix).
  - Untested locally: cover cap, content timeout (need signed-in data on a preview).
- Admin docs iframe no longer loads at admin start-up; it loads when the Docs tab opens (the lazy code already existed; the eager `src` defeated it).
- Coverflow (app grid): every card had `will-change:transform,opacity`, so a 200-card catalog made 206 compositor layers (~69 MB). Cards more than 4 slots from the centre (already opacity 0) now get `.cf-far` (`visibility:hidden; will-change:auto`): 15 layers (~7 MB), pixel-identical screenshot. Slots 3–4 stay as the fade buffer so transitions look the same. `content-visibility` was not used: the cards are absolutely positioned 3D-transformed boxes, which visibility handles without containment side effects.
- Service worker follow-up: all same-origin JS/CSS are network-first, because `?v=` numbers are not reliably bumped (this branch changed several files without bumping); only images and fonts are stale-while-revalidate.

## Wave 4 measurement, 2026-12-07 (local gzip server, Lighthouse mobile)

Biggest find: the two OffBit "Dot" fonts were 680 KiB TTFs each, 1.36 MiB of a 1.43 MiB page. Converted losslessly to WOFF2 (94 KiB and 72 KiB, same glyphs; TTF kept as second `src`), preloaded both on all four pages, and widened the metric fallback (`local()` Liberation Mono, Cousine, Droid Sans Mono, Roboto Mono, DejaVu Sans Mono; Courier New alone is missing on Android/Linux, so the swap shifted layout).

| Page | Before (score / LCP / CLS / weight) | After |
|---|---|---|
| index | 62 / 8.7 s / 0.051 / 1,430 KiB | 93–95 / 2.5 s / 0 / 231 KiB |
| docs | 51–66 / 4.7–8.4 s / 0.148 / 1,407 KiB | 99 / 2.3 s / 0 / 205 KiB |

Screenshots with fonts loaded and animations off: pixel-identical to the old build on both pages.

Not applied, with reason:
- Cover images through Vercel image optimisation: covers are animated GIFs (optimisation would freeze or re-encode them), and Hobby has a monthly source-image quota. Covers are already lazy (only the 5 nearest cards load) and cached by the service worker.
- `content-visibility` on the app grid: the coverflow cards are absolutely positioned 3D boxes; `visibility:hidden` on far cards gives the paint and layer saving without containment side effects (see above).
- Admin views as real URLs and `/app/view?m=`: a routing refactor of admin.js/app.html with no speed gain; left for a separate change.

Second pass: the Supabase library was render-blocking in the landing page's `<head>` (~1.5 s). It is now preloaded in `<head>` and executed just before the inline auth script that uses it (nothing earlier references it). index: 93–95 -> 99, FCP 2.1 s -> 0.9 s, LCP 2.0 s, CLS 0; auth client still initialises; pixel-identical. app.html keeps it in `<head>` on purpose: its session gate runs before the page shows.

Remaining Lighthouse notes, judged not slow: unused JS inside supabase.js (library, not ours); docs DOM size 1,450 elements (static guide text); short cache TTL on same-origin CSS/JS (deliberate: revalidated every load so deploys show at once; the service worker covers repeat visits); logo.svg without width/height attributes (sized in CSS, CLS 0).

## vercel.json headers were never applied (found 2026-12-08)

Production and preview responses carried none of the `headers` block (no X-Frame-Options, nosniff or Referrer-Policy; fonts at `max-age=0`), because Vercel ignores the top-level `headers` key when the legacy `routes` key is used. The same headers are now `continue: true` entries at the top of `routes`, with unchanged values and order (later entries override `Cache-Control`, so fonts get the 1-year immutable value). The ignored `headers` block is removed. Keep any future header in `routes`.

## Owner-approved data changes, 2026-12-08

- `activity_logs`: 1,709 rows older than 90 days deleted; pg_cron job `mrc_activity_logs_retention` (daily 19:17 UTC) keeps the 90-day window.
- OAuth clients: 2,279 of 2,336 never received a token and were deleted, with their expired codes; the 57 left all hold tokens (595 tokens untouched). pg_cron job `mrc_oauth_clients_prune` (daily 19:37 UTC) prunes clients older than a day with no token and no live code.
- The 10 modules in `content/semester 3/3.3/.gitkeep/` were moved up to `content/semester 3/3.3/` (10 renames through the MCP, then the stray `.gitkeep/.gitkeep` deleted). Saved progress lives in each browser under `mrc_modstore:<path>`; `loadModuleStore` now copies it from the old `.gitkeep/` path the first time a moved module opens.
- Category tidy-up (owner's yes, 2026-12-08): `2.1 Ident Fisio_Praktikum 1.html` -> `2.1 IDENT FISIO_Praktikum 1.html` (one category instead of two that differed only in case), and the 3.3 `SAM_DAUF_2.0.html` / `SAM_TAYAD_2.0.html` -> `3.3 CBT_SAM DAUF 2.0.html` / `3.3 CBT_SAM TAYAD 2.0.html` (they formed a stray "SAM" category). `MODULE_PATH_HISTORY` in app.html maps each new path to its earlier ones, so saved progress follows the file. Add an entry there whenever a module is renamed.
- `3.3 CBT_ CBT 1 SAM TAYAD.html` -> `3.3 CBT_CBT 1 SAM TAYAD.html` (removed the stray space that gave the title a leading space); history entry added to `MODULE_PATH_HISTORY`.
