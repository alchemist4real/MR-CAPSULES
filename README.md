<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/banner-chrome.svg">
    <img src="assets/banner.svg" alt="Mr. Capsules: practice questions following the UNSOED curriculum" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://mr-capsules.vercel.app"><img src="https://img.shields.io/badge/LIVE-mr--capsules.vercel.app-DCF4A2?style=flat-square&labelColor=0055A4" alt="Live site"></a>
  <a href="https://mr-capsules.vercel.app/docs"><img src="https://img.shields.io/badge/DOCS-interactive%20guide-DCF4A2?style=flat-square&labelColor=0055A4" alt="Docs"></a>
  <a href="#-mcp--api-gateway"><img src="https://img.shields.io/badge/MCP-native%20gateway-DCF4A2?style=flat-square&labelColor=0055A4" alt="MCP"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-CC%20BY--NC%204.0-DCF4A2?style=flat-square&labelColor=0055A4" alt="License"></a>
</p>

<p align="center">
  <a href="https://mr-capsules.vercel.app"><b>[ OPEN APP ]</b></a>&nbsp;&nbsp;
  <a href="#-native-apps--downloads"><b>[ DOWNLOAD APPS ]</b></a>&nbsp;&nbsp;
  <a href="https://mr-capsules.vercel.app/docs"><b>[ READ DOCS ]</b></a>&nbsp;&nbsp;
  <a href="https://mr-capsules.vercel.app/admin"><b>[ ADMIN PORTAL ]</b></a>&nbsp;&nbsp;
  <a href="#-local-development"><b>[ RUN LOCALLY ]</b></a>
</p>

---

## ◉ About

**Mr. Capsules** is an open-source, non-profit **practice-question platform that follows the UNSOED curriculum**.

Questions come as interactive HTML modules, “capsules”, that open in the browser on any device.

Three things make up the platform:

| Surface | What it is |
| :--- | :--- |
| **Study app** (`/app`) | A coverflow catalog of every module, sorted by semester and block, with progress saved on the device. |
| **Admin portal** (`/admin`) | A file manager for the content repository, a live HTML editor, a Kanban task board, user and division management, API keys and activity logs. |
| **MCP gateway** (`/api/mcp`) | A Model Context Protocol server, so AI assistants (Claude, ChatGPT, custom agents) can search, write and review content on the team's behalf. |

> Everything is plain HTML, CSS and JavaScript. There is no framework and no bundler; pages load fast because they ship almost nothing.

---

## ◉ Contents

- [Feature tour](#-feature-tour)
- [Native apps & downloads](#-native-apps--downloads)
- [How it works](#-how-it-works)
- [Content model](#-content-model)
- [Project structure](#-project-structure)
- [HTTP API](#-http-api)
- [MCP & API gateway](#-mcp--api-gateway)
- [Performance](#-performance)
- [Design system](#-design-system)
- [Local development](#-local-development)
- [Deployment](#-deployment)
- [Divisions & contribution workflow](#-divisions--contribution-workflow)
- [License & disclaimer](#-license--disclaimer)

---

## ◉ Feature tour

### Study app — `app.html`

- **Coverflow catalog.** Every module appears as a card with its cover art, grouped by semester and block. Far-away cards are hidden from rendering, so the carousel stays smooth with hundreds of modules.
- **Module viewer.** Modules open in place with a **collapsible top bar** (draggable reveal pill, swipe/tap/keyboard friendly, notch-safe). Answers, scores and position are saved per module in `localStorage` (`mrc_modstore:<path>`), synced to the cloud via `/api/modstore`, and survive renames and moves through a path-history map.
- **Guest pass.** Visitors can preview a limited set of modules without an account.
- **Mr. / Mrs. persona.** One toggle switches the app's persona and accent; the choice is remembered on the device.
- **Guided tour.** First-time users get a step-by-step walkthrough of the catalog and the viewer.
- **GIF reactions.** A built-in GIF picker (Klipy) for the social corners of the app.
- **Offline-friendly PWA & Web Push.** Installable on iPhone, iPad, Android, and desktop with a service worker, animated install guide, and VAPID Web Push alerts when content updates.

### Admin portal — `admin.html`

| Tab | What you can do |
| :--- | :--- |
| **Dashboard** | Uptime, member counts, a live activity stream, the contributor leaderboard and couple/synergy packages. |
| **Files** | Browse the content repository as a tree or grid, upload (large files in chunks), rename, move, delete files and folders, and edit HTML in CodeMirror with a live preview. Writes go straight to GitHub. |
| **Mounts** | Choose which GitHub repository and branch the portal reads and writes (primary and fallback). |
| **Users** | Roles (admin, contributor, banned), device lists, device blocking and password resets. |
| **Tasks** | A five-column Kanban board — `Open` → `In Progress` → `Developed` → `In Review` → `Done` — with type filters, notes and an audit log per task. |
| **API keys** | Create and revoke `mrc_…` keys for agents and scripts. |
| **Docs** | The documentation site, embedded. |

### Documentation — `docs.html`

A tabbed handbook: getting started, using the app, accounts and access, the admin portal, one tab per division (Management, Development, Review & QA) and the MCP and API guide. AI agents can edit it through the `docs_*` tools.

---

## ◉ Native apps & downloads

Mr. Capsules ships on **Windows**, **macOS**, **Android**, **iPhone**, and **iPad** without bundling `MR-CAPSULES-CONTENT` — modules always load live from `https://mr-capsules.vercel.app` and the CDN. You can also open this download list anytime inside the app via **Settings → Apps → Download**.

| Platform | Download | Engine & notes |
| :--- | :--- | :--- |
| **Windows (x64)** | [EXE Setup](https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/Mr.Capsules_2.0.0_x64-setup.exe) · [MSI](https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/Mr.Capsules_2.0.0_x64_en-US.msi) | **Tauri v2** (`currentUser` install, no admin needed). If SmartScreen prompts, choose *More info → Run anyway*. |
| **macOS (Apple Silicon)** | [DMG (arm64)](https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/Mr.Capsules_2.0.0_aarch64.dmg) | **Tauri v2** (unsigned). On first launch, right-click the app → **Open** (or *Privacy & Security → Open Anyway*). |
| **Android** | [APK (`apk-latest`)](https://github.com/alchemist4real/MR-CAPSULES/releases/download/apk-latest/mr-capsules-latest.apk) | Native WebView shell (v2/v3 signed, Play-Protect-safe minimal permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `POST_NOTIFICATIONS` — no `REQUEST_INSTALL_PACKAGES`). |
| **iPhone & iPad (PWA)** | Open [mr-capsules.vercel.app](https://mr-capsules.vercel.app) in Safari → **Share** → **Add to Home Screen** | **Recommended on iOS/iPadOS.** Free, instant updates, zero expiry, and Web Push alerts on iOS 16.4+. Use the in-app arrow guide via **Settings → Apps → Download**. |
| **iOS (Unsigned IPA)** | [IPA (sideload)](https://github.com/alchemist4real/MR-CAPSULES/releases/download/tauri-latest/mr-capsules-ios-unsigned.ipa) | **Tauri v2** unsigned build — requires **AltStore / SideStore / Sideloadly** (free Apple ID signing expires every 7 days). |
| **Desktop / Android PWA** | Click **Settings → Home App → Install** (Chrome/Edge) | Instant auto-update + Web Push notifications when **Alerts** is enabled. |

All releases live on GitHub:
- **Android APK & Play Store AAB:** [releases/tag/apk-latest](https://github.com/alchemist4real/MR-CAPSULES/releases/tag/apk-latest) (built by `.github/workflows/android-apk.yml`; see [`android/PLAY_STORE_GUIDE.md`](android/PLAY_STORE_GUIDE.md)).
- **Windows, macOS & iOS (Tauri v2):** [releases/tag/tauri-latest](https://github.com/alchemist4real/MR-CAPSULES/releases/tag/tauri-latest) (built by `.github/workflows/tauri-build.yml` from `src-tauri/`).

### Realtime updates & notifications

- **Open apps (Web, PWA, Android APK, Tauri v2):** subscribed to **Supabase Realtime** (`mrc-content-updates` / `content_updated`) for `<1s` in-app toast + live catalog sync whenever `MR-CAPSULES-CONTENT` is pushed.
- **Closed PWAs (iPhone/iPad 16.4+, Android, Desktop):** **VAPID Web Push** routed via `api/device.js` (`/api/push/*` → `lib/push.js`, staying within Vercel's 12-function limit). Subscriptions are stored in the private saves repo (`push/subscriptions.json`).
- **Closed native apps:** background Atom feed polling (`MR-CAPSULES-CONTENT/commits/main.atom`) every 15 minutes via `WorkManager` (Android) and `tauri-plugin-notification` (Tauri v2).
- **CDN freshness:** `MR-CAPSULES-CONTENT/.github/workflows/notify-content-update.yml` automatically purges jsDelivr cache for changed files and triggers `/api/push/broadcast` on every push to `main`.

---

## ◉ How it works

```mermaid
flowchart LR
    S["Student"] -->|"/app"| V["Vercel<br/>static pages + 12 functions"]
    A["Admin / contributor"] -->|"/admin"| V
    AI["AI assistant<br/>Claude · ChatGPT · agents"] -->|"MCP / OpenAPI<br/>OAuth PKCE or API key"| V
    V -->|"auth, users, tasks, logs"| SB[("Supabase<br/>Postgres + Auth + Realtime")]
    V -->|"Git Data API<br/>read & commit"| GH[("GitHub<br/>MR-CAPSULES-CONTENT")]
    V -.->|"/content/*, /cover/*"| GH
```

The code and the content live in **two repositories**:

- **`MR-CAPSULES`** (this repo) — pages, styles, client scripts, serverless functions.
- **`MR-CAPSULES-CONTENT`** — the modules themselves (`content/…`), cover images (`cover/…`) and the docs page source. The admin portal and the MCP tools write here through the GitHub Git Data API; `/content/*` and `/cover/*` are served from it by Vercel routes.

Which content repository and branch to use is resolved once per request from the **mount config** (`lib/mount.js`). A write never falls back to a different repository.

The **catalog** (`/api/content`) is built from the content repository's Git tree. It is cached per warm instance and keyed on the tree SHA, so it is rebuilt only when the content actually changes, and it answers with an `ETag`.

---

## ◉ Content model

```
content/
└── semester 3/
    └── 3.3/
        ├── 3.3 CBT_Set 1.html
        ├── 3.3 CBT_Set 2.html
        └── …
cover/
└── <module cover images>
```

- **Path:** `content/<semester>/<block>/<file>.html`.
- **Category and title come from the filename:** everything before the first `_` is the category, everything after is the title. `3.3 CBT_Set 2.html` → category `3.3 CBT`, title `Set 2`.
- Keep category spelling identical inside a block (`3.3 CBT`, not `3.3 Cbt`), or the catalog shows two groups.
- When a module is renamed or moved, add its old path to `MODULE_PATH_HISTORY` in `js/app/viewer.js` so students keep their saved progress.

---

## ◉ Project structure

```
MR-CAPSULES/
├── index.html            Landing page and sign-in
├── app.html              Study app
├── admin.html            Admin portal
├── docs.html             Documentation
│
├── tokens.css            Design tokens — colors, fonts, spacing (loaded first)
├── index-styles.css      Landing + study app styles
├── app-styles.css        Study app styles
├── admin-styles.css      Admin portal styles
├── docs-styles.css       Documentation styles (pruned from the admin sheet)
│
├── js/
│   ├── app/              Study app modules (catalog, coverflow, viewer, auth, guest, tour, …)
│   └── admin/            Admin modules (core, tree, editor, upload, users, workflow, apikeys, …)
├── fp.js, telemetry.js   Device fingerprint and telemetry
├── sw.js                 Service worker
├── data.js               Committed catalog snapshot (fallback)
│
├── api/                  Vercel functions — exactly 12, see below
├── lib/                  Shared server code (not deployed as functions)
│   ├── github.js         GitHub REST / Git Data helpers
│   ├── supabase.js       Supabase client and auth helpers
│   ├── mount.js          Content repository + branch resolution
│   ├── modstore.js       Per-module cloud save sync
│   ├── push.js           VAPID Web Push subscribe & broadcast
│   ├── activity-log.js   Writes to activity_logs
│   ├── content-commit.js Atomic multi-file commits
│   └── mcp/              MCP server: transport, auth, dispatch, validation, catalog
│       └── tools/        One file per tool group
│
├── android/              Native Android WebView shell, CI APK/AAB, Play Store guide
├── src-tauri/            Tauri v2 shell for Windows, macOS, and iOS
├── tauri-dist/           Minimal offline fallback page for Tauri v2
├── assets/               README banners (animated SVG), PWA icons, cassette art and OffBit fonts
├── manifest.webmanifest  Web app manifest for iPhone, iPad, Android, and desktop PWA
├── supabase/             SQL migrations (migrations/) and legacy scripts (legacy/)
├── scripts/              Local servers — not deployed
├── docs/                 Engineering notes (docs/upgrade-plan.md)
├── build.js              Build: catalog + allowlisted copy into public/ + minify
└── vercel.json           Routes, headers, region
```

> **Rule:** `api/` is capped at **12 files** by Vercel's Hobby plan. Never add a function — extend an existing one with an `action` parameter and a route, or put shared code in `lib/`.

---

## ◉ HTTP API

All functions run on Node.js in the `sin1` region. Most accept an `action` query or body field.

| Function | Public routes | Purpose |
| :--- | :--- | :--- |
| `api/content.js` | `/api/content` | Module catalog built from the content repo tree (ETag-cached). |
| `api/admin.js` | `/api/admin`, `/api/review-tools`, `/api/guest-cleanup` | File operations on the content repo, users, roles, devices, logs. |
| `api/tasks.js` | `/api/tasks` | Kanban: list, create, claim, submit, review, approve, reject, notes, logs. |
| `api/divisions.js` | `/api/divisions` | Division membership and WhatsApp links. |
| `api/contributions.js` | `/api/contributions` | Points, leaderboard, couple/synergy packages. |
| `api/device.js` | `/api/device/*`, `/api/telemetry`, `/api/modstore`, `/api/push/*` | Device registration, Safari ITP handling, telemetry ingest, cloud save sync, and VAPID Web Push. |
| `api/env.js` | `/api/env`, `/api/config`, `/api/uptime` | Public client config and personal uptime. |
| `api/klipy.js` | `/api/klipy` | GIF search proxy. |
| `api/mcp.js` | `/api/mcp`, `/api/actions/*`, `/api/upload`, `/.well-known/oauth-protected-resource` | MCP server and REST actions. |
| `api/openapi.js` | `/api/openapi.json`, `/.well-known/ai-plugin.json` | OpenAPI 3.0.3 schema generated from the MCP tool list. |
| `api/authorize.js` | `/authorize`, `/register`, `/.well-known/oauth-authorization-server` | OAuth authorization endpoint, dynamic client registration, discovery. |
| `api/token.js` | `/token` | OAuth token endpoint (PKCE S256, refresh-token rotation). |

---

## ◉ MCP & API gateway

The gateway speaks MCP over **Streamable HTTP** at:

```
https://mr-capsules.vercel.app/api/mcp
```

### Authentication

Any one of:

1. **OAuth 2.0 with PKCE** — clients discover everything from `/.well-known/oauth-authorization-server` and register themselves (RFC 8414, RFC 7591, RFC 8707). This is what Claude.ai and ChatGPT connectors use.
2. **API key** — `Authorization: Bearer mrc_…`, created in **Admin → API Keys**.
3. **Supabase session JWT** — used by the site's own pages.

### Built for low token cost

| Technique | Effect |
| :--- | :--- |
| **Role-filtered tool list** | `tools/list` shows only tools the caller may use. A regular member sees about 28 tools instead of 90+. |
| **Lite profile** — `/api/mcp?profile=lite` | Lists just six tools: `search_tools`, `describe_tool`, `call_tool` and three core read tools. The agent looks up other tools on demand, so the full catalog never enters its context. |
| **Server instructions** | `initialize` returns a short usage guide, so tool descriptions can stay one or two sentences. |
| **Annotations** | Every tool carries `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`, so clients can auto-approve safe reads. |
| **Compact results** | Results are compact JSON; lists and trees are paged (`limit`, default 200) and drop SHAs unless `include_sha: true`. |
| **Batch tools** | One call instead of many — see below. |

### Batch tools

| Tool | What it does |
| :--- | :--- |
| `content_commit` | Upload, rename and delete many files or folders in **one atomic Git commit**. Every op is validated before anything is written; pass `expected_head` to fail safely if someone else committed first. |
| `content_get_many` | Read up to 20 modules at once, with a per-file `max_chars` cap. |
| `tasks_create_batch` | Create up to 50 tasks in one call. |
| `tasks_review_batch` | Start review, approve or reject up to 50 tasks, with a result per task. |

### Custom tools

The superadmin can add tools at runtime with `mcp_create_tool`. A custom tool is **data, not code**: a fixed pipeline of up to 10 built-in tool calls. Step arguments can reference the tool's arguments (`{{params.x}}`) and earlier results (`{{steps.find.result.matches.0.path}}`); a string that is exactly one template keeps the value's type, and a missing path becomes `null`. Definitions live in the `mcp_custom_tools` table, and the tools show up in `tools/list` and `search_tools` for every role at or above `min_role`.

```json
{
  "name": "find_and_read",
  "description": "Search modules and read the best match.",
  "inputSchema": { "type": "object", "properties": { "query": { "type": "string" }, "max_chars": { "type": "number", "default": 8000 } }, "required": ["query"] },
  "steps": [
    { "id": "find", "tool": "content_search", "args": { "query": "{{params.query}}" } },
    { "id": "read", "tool": "content_get_many", "when": "{{steps.find.result.matches.0.path}}",
      "args": { "paths": ["{{steps.find.result.matches.0.path}}"], "max_chars": "{{params.max_chars}}" } }
  ],
  "output": { "matches": "{{steps.find.result.matches}}", "file": "{{steps.read.result}}" },
  "min_role": "authenticated"
}
```

Safety rules:

- **Caller's permissions.** Each step goes through the normal dispatch path with the caller's own account, so a custom tool can never do more than its caller could do directly.
- **No code.** Templates are plain paths: no expressions, no prototype keys (`__proto__`, `constructor`, `prototype`), and they may only point at declared params or earlier steps.
- **Built-in steps only.** Steps cannot call custom or meta-tools, the `mcp_*` tools, codebase writes, account, role, API key or OAuth token changes, `config_update`, `system_cleanup_guests`, chunked `upload_*` sessions or the sandbox file tools.
- **Bounded.** Max 10 steps and 32 KB per definition; each step times out after 15 s (`timeout_ms`), the whole run after 25 s. `on_error: "continue"` keeps going after a failed step; `when` skips a step.
- **Retry-safe.** Arguments may arrive as an object or a JSON string and are coerced to the schema (`"3"` → 3, `"true"` → true). Creating the same definition twice is a no-op, a changed one bumps `version`, and deleting a missing tool still succeeds. `dry_run: true` validates without saving; add `sample_params` to run the read-only steps.

### Tool groups

| Group | Examples |
| :--- | :--- |
| Content | `content_search`, `content_get`, `content_list`, `content_tree`, `content_upload`, `content_rename`, `content_delete`, `cover_*` |
| Uploads | `upload_init`, `upload_chunk`, `upload_commit`, `upload_status`, `upload_cancel` |
| Tasks & review | `tasks_*`, `review_*` |
| People | `users_*`, `divisions_*`, `contributions_*`, `account_manager` |
| Docs | `docs_get`, `docs_add_section`, `docs_update_section` |
| DoctorTablet | `doctortablet_*` — a personal medical-notes vault |
| System | `system_health`, `activity_logs`, `config_*`, `apikeys_*`, `oauth_tokens_*`, `codebase_*`, `mcp_*_tool` |

### Connect a client

**Claude.ai / Claude Desktop** — Settings → Connectors → *Add custom connector* → URL `https://mr-capsules.vercel.app/api/mcp` → Connect. Sign-in runs through OAuth automatically.

**Claude Code**

```bash
claude mcp add --transport http mr-capsules https://mr-capsules.vercel.app/api/mcp
```

**ChatGPT custom GPT (Actions)** — *Create new action* → *Import from URL*:

| Preset | Schema URL |
| :--- | :--- |
| Essentials (fits the 30-action limit) | `https://mr-capsules.vercel.app/api/openapi.json` |
| Content & files | `https://mr-capsules.vercel.app/api/openapi.json?category=content` |
| Tasks & Kanban | `https://mr-capsules.vercel.app/api/openapi.json?category=tasks` |
| DoctorTablet | `https://mr-capsules.vercel.app/api/openapi.json?category=doctortablet` |

Authentication: either **API key (Bearer)** with your `mrc_…` key, or **OAuth** with authorization URL `/authorize`, token URL `/token`, scope `mcp`. Privacy policy URL: `https://mr-capsules.vercel.app/privacy`.

---

## ◉ Performance

Lighthouse scores 96–99 on the landing and docs pages, with zero layout shift.

| Layer | What we do |
| :--- | :--- |
| **Build** | `build.js` copies only allowlisted files into `public/` and minifies every JS and CSS file with esbuild (about 30% smaller). |
| **Fonts** | OffBit is served as WOFF2, preloaded, with a metric-matched local fallback so text never jumps. |
| **Service worker** | Pages: network-first with a cached fallback. Same-origin JS/CSS: network-first, so a deploy is picked up immediately. Images and fonts: stale-while-revalidate. CDN libraries: cache-first. Covers: cache-first, capped at 80 entries. Modules: network-first with offline fallback. API calls and auth are never cached. |
| **HTTP headers** | Fonts are `immutable` for a year; assets and icons are cached for a day with a week of `stale-while-revalidate`; `sw.js` is `no-cache`. Security headers (HSTS, `nosniff`, `SAMEORIGIN`, referrer policy) on every response. |
| **Rendering** | Coverflow cards far from the center use `visibility: hidden`; heavy admin views render lazily; the docs iframe loads only when its tab opens. |
| **Database** | Indexed activity logs, a nightly retention job and a nightly OAuth-client prune (Supabase `pg_cron`). |

---

## ◉ Design system

The look is deliberately small and consistent: two greens, two blues, one dot-matrix typeface.

| Token | Value | Used for |
| :--- | :--- | :--- |
| `--c1` | `#DCF4A2` Creamy Avocado | Page background |
| `--c2` | `#C7E885` Deep Avocado | Panels, cards, raised surfaces |
| `--c3` | `#0055A4` French Blue | Text, borders, icons |
| `--c4` | `#003870` Deep French Blue | Active state, badges, danger |

- **Typeface:** *OffBit Dot* / *OffBit Dot Bold* for display text, OffBit for UI text.
- **Shapes:** thin French-blue outlines, rounded corners, pill-shaped tags, uppercase tracked labels, bracketed text links — `[ READ DOCS ]`.
- **Rules for contributors:** use tokens from `tokens.css`, never raw colors; put styles in the page stylesheet, not in `style=""` attributes (inline styles are reserved for states toggled by JavaScript).

---

## ◉ Local development

**Requirements:** Node.js 22 or newer, npm.

```bash
git clone https://github.com/alchemist4real/MR-CAPSULES.git
cd MR-CAPSULES
npm install

npm run dev        # full local server on http://localhost:3000 — pages + API functions
npm run build      # produce public/ exactly as Vercel will serve it
```

`npm run dev` serves `/`, `/app`, `/docs` and `/admin`, and runs the real `api/` handlers with the same routes as `vercel.json`. `npm run dev:mock` starts a minimal server for the contributions API only.

### Environment variables

Put these in `.env.local` (never commit it). Only the names are listed here.

| Variable | Needed for |
| :--- | :--- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Database, auth, server-side queries |
| `GITHUB_TOKEN` | Reading and committing to the content repository |
| `GITHUB_OWNER`, `GITHUB_CONTENT_OWNER`, `GITHUB_CONTENT_REPO` | Which repositories to use (defaults exist) |
| `SUPERADMIN_EMAIL` | The one account with full rights; when unset, nobody is superadmin |
| `KLIPY_API_KEY` | GIF search |
| `IP_HASH_SALT` | Hashing IPs in telemetry |
| `MCP_TOOL_SIGNING_SECRET` | Signing server-issued upload records (defaults to the service key) |
| `DOCTORTABLET_API_URL` | DoctorTablet tools |
| `CONTENT_CDN` | Optional CDN base for module files |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push (VAPID) notifications for PWA |
| `PUSH_BROADCAST_SECRET` | Authenticates `POST /api/push/broadcast` from `MR-CAPSULES-CONTENT` CI |

---

## ◉ Deployment

- **Vercel**, Hobby plan, region `sin1`. Every push to `main` deploys to production.
- Build command `npm run build`, output directory `public/`.
- Routes, headers and clean URLs live in `vercel.json`. Header rules are written as `continue: true` routes, because a `routes` array makes Vercel ignore the top-level `headers` key.
- Database changes go in `supabase/migrations/` and are applied to the Supabase project before the code that needs them ships.

---

## ◉ Divisions & contribution workflow

```mermaid
flowchart LR
    M["Management<br/>plans & assigns"] --> D["Development<br/>builds the module"] --> R["Review & QA<br/>checks every answer"] --> X(("Done"))
    R -. "rejected with notes" .-> D
```

1. **Management** creates tasks on the Kanban board, assigns them, and manages members and announcements.
2. **Development** builds the modules with AI-assisted “vibe coding” (prompting Claude or another assistant, then polishing the HTML in the admin editor) and moves the task to *Developed*.
3. **Review & QA** opens the live preview, checks each answer, and approves (→ *Done*) or rejects with notes.

Contributors earn points for uploads and for tasks that reach *Done*; they appear on the dashboard leaderboard. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full guide.

---

## ◉ License & disclaimer

The platform code is released under the **Educational Non-Profit License (CC BY-NC 4.0)** — see [LICENSE](LICENSE).

Mr. Capsules is an independent student initiative, not an official UNSOED service. The questions are for practice only. If something here should not be, contact the maintainers and it will be reviewed and taken down.

---

<p align="center">
  <img src="logo.svg" alt="" width="56"><br>
  <sub>PRESERVING KNOWLEDGE&nbsp;&nbsp;•&nbsp;&nbsp;SHARING OPPORTUNITIES&nbsp;&nbsp;•&nbsp;&nbsp;EMPOWERING STUDENTS</sub><br>
  <b>MR. CAPSULES · SINCE AUGUST 2025</b>
</p>
