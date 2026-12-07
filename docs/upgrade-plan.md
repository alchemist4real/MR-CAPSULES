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

## Wave 4: measure and repeat until nothing is slow

1. Build, then serve locally and on the PR preview.
2. Run Lighthouse (mobile) for every page and time every API read.
3. Each miss against "Done when" becomes a fix task; run another build wave; repeat until two passes find nothing.

Measuring signed-in flows (catalog, CBT, admin data) needs the owner's account; those are listed for manual checking.

## Not applicable (with reason)

- On-device AI, passkeys, WebMCP, canvas/WebGL, carousel restyling and motion restyling: these would add features or change the look. Out of scope for this upgrade.
