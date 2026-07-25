# PulseScribe — Development Progress Log

> **How this file works:** Every chat session appends a new entry at the top. Each entry records what was built, key decisions, files touched, and open items for the next session.

---

## Session 8 — 2026-07-09

### Summary
Security hardening + billing enforcement sprint. Four surgical tasks applied on top of the existing architecture without touching the recording pipeline. **7 new files · ~816 new lines · 11 files modified.**

### Tasks completed

**Task 1 — V8 Bytecode:** Replaced `vite.config.ts` + `tsc` pipeline with `electron-vite`. `build.bytecode: true` on main + preload. Renderer excluded (browser context). New file: `electron.vite.config.ts`.

**Task 2 — Electron Fuses:** `scripts/apply-fuses.js` + `scripts/afterPack.js`. Registered via `afterPack` hook in `electron-builder.yml`. Applied: `EnableEmbeddedAsarIntegrityValidation=true`, `OnlyLoadAppFromAsar=true`, `RunAsNode=false`, `EnableNodeOptionsEnvironmentVariable=false`.

**Task 3 — 120-Minute Timer:** `src/main/usageTimer.ts` — `electron-store` (encrypted) local persistence + Supabase soft-sync. `syncFromSupabase()` on login overwrites local store (`Math.max(server, local)`) to prevent reset exploit. `syncToSupabase()` called after every meeting end. Three new IPC channels + handlers. Migration `003_free_minutes_used.sql` adds the DB column.

**Task 4 — UI Paywall:** `useUsageTimer` hook (subscribes to `MINUTES_TICK`/`LIMIT_REACHED` IPC). `FreeTierPaywall` full-panel overlay (z-50, non-dismissable). `UsageBadge` warning at 90+ minutes. Record button disabled + `useCaptureState` auto-stops mic loopback on `LIMIT_REACHED`.

### Files created this session
| File | Lines | Role |
|---|---|---|
| `electron.vite.config.ts` | 94 | Unified build with bytecode for main+preload |
| `scripts/apply-fuses.js` | 95 | Electron Fuses flipper |
| `scripts/afterPack.js` | 85 | electron-builder afterPack hook |
| `src/main/usageTimer.ts` | 224 | Timer, electron-store, Supabase sync |
| `src/renderer/hooks/useUsageTimer.ts` | 72 | React IPC bridge for timer state |
| `src/renderer/components/FreeTierPaywall.tsx` | 204 | Paywall overlay + UsageBadge |
| `supabase/migrations/003_free_minutes_used.sql` | 42 | DB column for timer sync |
| **Session 8 total** | **816** | |

### Key modified files
`package.json` · `electron-builder.yml` · `src/shared/types.ts` · `src/main/main.ts` · `src/preload/preload.ts` · `src/renderer/App.tsx` · `src/renderer/components/LiveScribeTab.tsx` · `src/renderer/hooks/useCaptureState.ts` · `.github/workflows/release.yml` · `.env.example` · `REFERENCE.md` (full rewrite)

### Open items going into Session 9
- [ ] Stripe `checkout.session.completed` webhook → save `stripe_customer_id` to profiles
- [ ] In-app Slack webhook URL config in `SettingsPanel.tsx`
- [ ] `electron-updater` auto-update integration
- [ ] Vitest unit tests: `useTranscript`, `useAuth`, `useCaptureState`, `useUsageTimer`
- [ ] Playwright E2E: onboarding → BYOK → recording → 120-min limit flow
- [ ] Windows export path fix for non-standard user dirs
- [ ] macOS code signing (Apple Developer ID + notarization)
- [ ] `/api/sitemap` route for SEO

---

## Session 7 — 2026-07-09

### Summary
Built the complete Next.js web infrastructure for PulseScribe: landing page, auth gateway, API routes, and all configuration. This is a separate project (`pulsescribe-web/`) deployed to Vercel at zero cost alongside the desktop app. **29 files · 2,812 lines of TypeScript/TSX/CSS/config.**

### New project created: `pulsescribe-web/`

#### Architecture
```
pulsescribe-web/
├── src/
│   ├── app/
│   │   ├── layout.tsx              ← Root layout, OG metadata, CSP headers
│   │   ├── page.tsx                ← Landing page (Server Component)
│   │   ├── globals.css             ← Tailwind base, shimmer, dot-grid, scrollbar
│   │   ├── auth/page.tsx           ← Deep-link auth gateway (Client Component)
│   │   └── api/
│   │       ├── webhook/slack/      ← PRO Slack relay (JWT + tier gate)
│   │       ├── stripe/webhook/     ← Stripe subscription tier promotion/demotion
│   │       └── download/           ← OS-aware download redirect proxy
│   ├── components/landing/
│   │   ├── Navbar.tsx              ← Sticky nav, mobile menu, dynamic download CTA
│   │   ├── HeroSection.tsx         ← Full-bleed hero, radial glow, platform badges
│   │   ├── FeaturesSection.tsx     ← 8-card feature grid with tier badges
│   │   ├── AntiBotSection.tsx      ← 7-row comparison table vs meeting bots
│   │   ├── PricingSection.tsx      ← 3-tier pricing cards (FREE/PLUS/PRO highlighted)
│   │   ├── TrustShield.tsx         ← SmartScreen/Gatekeeper accordion
│   │   ├── Footer.tsx              ← Site footer with links
│   │   └── useOSDetection.ts       ← navigator.userAgent hook → download URL + label
│   ├── lib/
│   │   ├── supabase.ts             ← Browser + admin clients, JWT verifier
│   │   └── slack.ts                ← Full Markdown → Slack Block Kit converter
│   ├── middleware.ts               ← Edge middleware: HSTS, bot guard, early JWT check
│   └── types/index.ts              ← All shared TypeScript types
├── vercel.json                     ← Function config, security headers, redirects
├── next.config.ts                  ← Security headers, env var exposure
├── tailwind.config.ts              ← Design tokens (#0B0F19, cyan/indigo gradients)
└── [standard config files]
```

### Architecture decisions made

**Server vs Client Components:**
- `page.tsx`, `AntiBotSection`, `PricingSection`, `FeaturesSection`, `Footer` are Server Components — zero client-side JS, rendered at build time
- `Navbar`, `HeroSection`, `TrustShield`, `auth/page.tsx` are `'use client'` — require `useState`, `useEffect`, or `navigator`

**OS Detection hook (`useOSDetection.ts`):**
- Runs only in `useEffect` (never on server) to avoid SSR/hydration mismatch
- Detects `x64` vs `arm64` using `navigator.userAgentData.platform` (Chromium) with UA string fallback
- Returns skeleton loading state during SSR, real label after hydration

**Auth deep-link flow (`auth/page.tsx`):**
- `onAuthStateChange` fires after Magic Link click or Google OAuth redirect
- Extracts `refresh_token` + `access_token` from the Supabase session
- Redirects to `scribeglide://auth?refresh_token=...&access_token=...`
- Countdown fallback retries the redirect after 5 seconds if the app didn't open
- Animated "cryptographic handoff" loading state with token flow log

**Slack webhook route (`/api/webhook/slack`):**
- Double-checks tier in DB — never trusts the client's claimed tier
- SSRF guard validates `webhookUrl` starts with `https://hooks.slack.com/`
- Returns explicit `403` with upgrade message for FREE/PLUS users
- Full Block Kit: header, H2 dividers, H3 sections, action item checkboxes, footer context

**Stripe webhook route (`/api/stripe/webhook`):**
- Zero npm dependencies — HMAC-SHA256 verification using Web Crypto API
- Replay attack protection: rejects events older than 5 minutes
- Constant-time signature comparison to prevent timing attacks
- Handles `subscription.created`, `subscription.updated`, `subscription.deleted`, `invoice.payment_failed`
- `past_due` subscriptions keep their tier (grace period); `canceled`/`unpaid` → FREE

**`/api/download` proxy:**
- All download links in the UI point to `/api/download?os=windows|mac&arch=x64|arm64`
- 302 redirect to the exact GitHub Release asset filename
- Enables analytics logging and future CDN migration without touching the UI

**Vercel zero-cost deployment:**
- All routes are Serverless Functions (not Edge Functions) — needed for `crypto.subtle` in the Stripe handler
- Function memory tuned per route: download=128MB, webhooks=256MB
- Security headers set in both `vercel.json` and `next.config.ts` (belt + suspenders)

### Files created this session

| File | Lines | Role |
|---|---|---|
| `src/types/index.ts` | 75 | All shared TypeScript interfaces |
| `src/lib/supabase.ts` | 82 | Browser + admin Supabase clients, JWT verifier |
| `src/lib/slack.ts` | 177 | Markdown → Slack Block Kit converter |
| `src/middleware.ts` | 72 | Edge middleware: bot guard, HSTS, early auth check |
| `src/app/globals.css` | 113 | Tailwind base + custom utilities |
| `src/app/layout.tsx` | 78 | Root layout, metadata, OG tags |
| `src/app/page.tsx` | 40 | Landing page assembly (Server Component) |
| `src/app/auth/page.tsx` | 406 | Auth gateway + protocol redirect + animated handoff |
| `src/app/api/webhook/slack/route.ts` | 153 | PRO Slack webhook relay |
| `src/app/api/stripe/webhook/route.ts` | 270 | Stripe subscription tier management |
| `src/app/api/download/route.ts` | 60 | OS-aware download redirect proxy |
| `src/components/landing/Navbar.tsx` | 134 | Sticky nav with mobile hamburger |
| `src/components/landing/useOSDetection.ts` | 107 | OS/arch detection hook |
| `src/components/landing/HeroSection.tsx` | 149 | Hero section with dynamic download button |
| `src/components/landing/FeaturesSection.tsx` | 140 | 8-card feature grid |
| `src/components/landing/AntiBotSection.tsx` | 161 | Bot comparison table |
| `src/components/landing/PricingSection.tsx` | 230 | 3-tier pricing cards |
| `src/components/landing/TrustShield.tsx` | 227 | SmartScreen/Gatekeeper accordion |
| `src/components/landing/Footer.tsx` | 138 | Site footer |
| `next.config.ts` | — | Next.js config + CSP headers |
| `tailwind.config.ts` | — | Design tokens (#0B0F19 base) |
| `vercel.json` | — | Vercel function config + redirects |
| `package.json`, `tsconfig.json`, `postcss.config.js` | — | Standard config |
| `.env.example`, `.gitignore`, `.eslintrc.json` | — | Dev tooling |
| `../supabase/migrations/002_stripe_customer_id.sql` | — | Adds `stripe_customer_id` column |
| **Session 7 total** | **2,812** | |

### Open items going into Session 8
- [ ] In-app Slack webhook URL configuration in `SettingsPanel.tsx` (desktop app)
- [ ] `electron-updater` auto-update integration in `main.ts`
- [ ] Vitest unit tests: `useTranscript`, `useAuth`, `useCaptureState`
- [ ] Playwright E2E: onboarding → BYOK → recording flow
- [ ] Windows export path fix (`app.getPath('documents')` on Windows with non-standard user dirs)
- [ ] Stripe Checkout `customer.created` webhook to save `stripe_customer_id` to profiles
- [ ] `/api/sitemap` route for SEO
- [ ] macOS code signing guide (Apple Developer ID + notarization workflow)

---

## Session 6 — 2026-07-06

### Summary
CI/CD DevOps session. Produced a complete, production-grade GitHub Actions release pipeline. Three new files: the main release workflow, a lightweight CI workflow for PRs, and updates to `electron-builder.yml` to add the `portable` Windows target. The pipeline enforces Node 20.x, runs parallel matrix builds on `windows-latest` and `macos-latest`, compiles unsigned portable `.exe` and `.dmg` binaries, and publishes them to an automated GitHub Release.

### Files created / modified
| File | Action | Description |
|---|---|---|
| `.github/workflows/release.yml` | ✅ Created | Full release pipeline — 3 jobs, matrix build, auto GitHub Release |
| `.github/workflows/ci.yml` | ✅ Created | PR/push CI — typecheck, lint, unit tests, Vite smoke test |
| `electron-builder.yml` | ✅ Modified | Added `portable` win target + deterministic `artifactName` fields |
| `progress.md` | ✅ Updated | Session 6 entry |

### Architecture decisions made

**3-job pipeline design:**
- `validate` — runs on cheap `ubuntu-latest` first; fails fast on typecheck/lint/test errors before spinning up expensive mac/windows runners
- `build` — parallel matrix across `windows-latest` and `macos-latest`; `needs: validate` gates it
- `release` — collects artifacts from both runners, renames them deterministically, creates the GitHub Release; `needs: build` gates it

**Why `portable` not `nsis` for CI:**
The spec explicitly requires a portable `.exe`. A portable binary is a single file users can run from anywhere without an installer — better for a GitHub Release download. `nsis` (installer) is retained in `electron-builder.yml` for local `npm run dist:win` builds.

**Two DMG architectures (x64 + arm64):**
`macos-latest` runners are x64 but `electron-builder` cross-compiles arm64 using Rosetta. Both are attached to the release so Apple Silicon users get a native binary without Rosetta translation overhead.

**Unsigned binaries — intentional:**
`CSC_IDENTITY_AUTO_DISCOVERY=false` and `hardenedRuntime=false` in CI. Code signing requires paid certificates (Apple Developer ID ~$99/yr, Windows EV cert ~$300/yr). The release notes include instructions for users to bypass Gatekeeper (right-click → Open) and Windows SmartScreen (click "More info" → "Run anyway").

**`DEEPGRAM_API_KEY` not injected into CI:**
The master Deepgram key is never set as a GitHub Actions secret — the production binary fetches short-lived tokens from the `get-deepgram-token` Edge Function at runtime. This means even if someone extracts the binary, there is no master key to find.

**Semantic pre-release detection:**
`prerelease: ${{ contains(github.ref_name, '-') }}` — tags like `v1.0.0-beta.1` or `v2.0.0-rc.1` are automatically marked as pre-releases on GitHub. Stable tags (`v1.0.0`) are marked as "latest".

**`concurrency` guards:**
- Release workflow: `cancel-in-progress: false` — never cancel a running release, two simultaneous tags on the same ref would be a very unusual race but could corrupt a release
- CI workflow: `cancel-in-progress: true` — cancel stale CI runs when new commits arrive on the same PR branch

**Version stamping:**
The workflow reads the git tag and patches `package.json` version before building so electron-builder embeds the correct version in the binary (shown in About dialog, window title, etc).

### How to trigger a release
```bash
# 1. Ensure main is clean and tests pass locally
npm run typecheck && npm run lint && npm run test

# 2. Tag the commit
git tag v1.0.0
git push origin v1.0.0

# 3. Watch the pipeline
# GitHub → Actions → Release workflow
# Three jobs run: validate → build (parallel) → release

# Pre-release example
git tag v1.1.0-beta.1
git push origin v1.1.0-beta.1
```

### GitHub Secrets required
Set these in GitHub → Settings → Secrets and variables → Actions → New repository secret:

| Secret name | Value |
|---|---|
| `PULSESCRIBE_SUPABASE_URL` | Your Supabase project URL |
| `PULSESCRIBE_SUPABASE_ANON_KEY` | Your Supabase anon/public key |
| `PULSESCRIBE_SUPABASE_FUNCTIONS_URL` | `<SUPABASE_URL>/functions/v1` |
| `VITE_SUPABASE_FUNCTIONS_URL` | Same value — needed for Vite renderer build |

### Open items going into Session 7
- [ ] Stripe webhook Edge Function (`supabase/functions/stripe-webhook/index.ts`) — calls `admin_set_user_tier()` on subscription events
- [ ] In-app Slack webhook URL configuration in `SettingsPanel.tsx`
- [ ] Vitest unit tests for `useTranscript`, `useAuth`, `useCaptureState`
- [ ] Playwright E2E test for onboarding → BYOK entry → recording flow
- [ ] Windows `%APPDATA%` export path fix in `main.ts`
- [ ] `electron-updater` auto-update integration
- [ ] macOS code signing setup guide (Apple Developer ID + notarization)

---

## Session 5 — 2026-07-06

### Summary
Documentation and developer-experience session. Produced the complete `REFERENCE.md` — a single-file developer companion covering the full directory tree, every command, all 7 external API integrations with pricing/setup steps, environment variable reference table, OS permissions, VS Code setup, architecture diagrams, data flow diagram, paywall gate table, troubleshooting guide, and a development checklist.

### What was built
| File | Action | Description |
|---|---|---|
| `REFERENCE.md` | ✅ Created | Complete developer reference (12 sections) |
| `progress.md` | ✅ Updated | Session 5 entry added |

### Key information captured in REFERENCE.md
- **Full annotated directory tree** — every file with one-line purpose description
- **All 7 external APIs** — Supabase, Deepgram, OpenAI, Google Gemini, Nvidia NIM, Slack, Google OAuth — each with signup URL, free tier details, pricing, key format, and exact setup steps
- **Environment variable table** — which process reads each var, whether it's required in prod vs dev, security notes
- **Edge Function secrets** — exactly which `supabase secrets set` commands to run and why
- **All npm + supabase CLI commands** — grouped by first-time setup / daily dev / build+package / testing / git workflow
- **OS permissions** — macOS `tccutil reset` commands, Linux ALSA deps, Windows notes
- **Architecture diagram** — 3-process IPC model, client vs server-side AI routing
- **Data flow** — Mic+system audio → PCM → Deepgram WS → segments → React → AI context
- **Paywall gate reference table** — all 9 features mapped across FREE/PLUS/PRO, where gates are enforced client vs server
- **Troubleshooting** — 10 specific error scenarios with exact fix commands
- **Development checklist** — 12-item pre-session orientation checklist
- **Recommended development order** — 10-step sequence from zero to fully working app

### Decisions / notes
- `REFERENCE.md` is the file to open first on any new development session
- The "Recommended Development Order" section (§12) is the fastest path for someone setting up for the first time
- Stripe webhook integration for tier upgrades is documented as a future step (calls `admin_set_user_tier()` SQL function defined in `001_profiles.sql`)
- For local dev without deployed Edge Functions: set `PULSESCRIBE_DEEPGRAM_API_KEY` as a fallback — `main.ts` detects the missing `SUPABASE_FUNCTIONS_URL` and uses it directly

### Open items going into Session 6
- [ ] Stripe webhook Edge Function (`supabase/functions/stripe-webhook/index.ts`) — listens for `customer.subscription.updated` events and calls `admin_set_user_tier()` to promote/demote users
- [ ] In-app Slack webhook URL configuration field in `SettingsPanel.tsx` (currently users must paste the URL directly into the Supabase DB)
- [ ] Vitest unit tests for `useTranscript`, `useAuth`, `useCaptureState` hooks
- [ ] Playwright E2E test for the onboarding → BYOK key entry → transcript recording flow
- [ ] Windows `%APPDATA%` export path fix in `main.ts` `EXPORT_MARKDOWN` handler
- [ ] Auto-updater integration (`electron-updater`) so shipped users receive new versions

---

## Session 4 — 2026-07-03



### Summary
Completed the entire application. Every file listed in the Session 2 open-items checklist is now written. The project is a fully runnable Electron app from `npm install && npm run dev`. Total: **38 files, 4,390 lines** of production TypeScript/TSX/CSS/config.

### Architecture decisions made
- **Both tabs kept always-mounted** in `App.tsx` using `absolute inset-0` + `opacity-0 / pointer-events-none` toggling instead of conditional rendering. This ensures the transcript feed never resets when the user switches to the Copilot tab and back during a live call.
- **`useTranscript` uses a `ref` mirror** (`finalSegmentsRef`) alongside the React state array so that `fullTranscriptText` can be computed synchronously for AI prompt injection without triggering extra re-renders on every interim Deepgram chunk.
- **Minimal markdown → HTML** in `CopilotTab.tsx` uses XSS-safe manual replacement (escape first, then transform) instead of pulling in `react-markdown`, keeping the bundle lean. `react-markdown` is noted as a Session 4 upgrade option.
- **`isLoading` timeout** in `useAuth` is set to 3500 ms — long enough for `did-finish-load` + Supabase token revalidation roundtrip over a slow connection, but short enough that a genuinely new FREE user doesn't stare at a spinner.
- **`sync-slack` Edge Function reads the webhook URL from the DB**, never from the client payload, to prevent SSRF. It also validates the URL starts with `https://hooks.slack.com/` before posting.
- **OpenAI `gpt-4o` used for Pro+image**, `gpt-4o-mini` for all other Plus/Pro text requests — cost control while keeping vision capability available.
- **macOS entitlements** (`build/entitlements.mac.plist`) include `com.apple.security.screen-recording` and `com.apple.security.device.audio-input` which are required for App Store / notarization approval.

### Files created this session
| File | Lines | Role |
|---|---|---|
| `package.json` | 38 | All deps + npm scripts |
| `tsconfig.json` | 22 | Renderer (Vite/ESNext/bundler) |
| `tsconfig.main.json` | 18 | Main process (CommonJS) |
| `tsconfig.preload.json` | 18 | Preload scripts (CommonJS) |
| `vite.config.ts` | 28 | Vite bundler, dual HTML entry points |
| `tailwind.config.ts` | 45 | Design tokens, animations |
| `postcss.config.js` | 6 | Tailwind + autoprefixer |
| `electron-builder.yml` | 55 | macOS DMG, Windows NSIS, Linux AppImage |
| `.env.example` | 12 | Safe-to-commit env template |
| `.gitignore` | 14 | Ignores dist/, .env, *.enc |
| `.vscode/extensions.json` | 10 | Recommended VS Code extensions |
| `build/entitlements.mac.plist` | 30 | macOS mic + screen + network entitlements |
| `src/renderer/index.css` | 123 | Tailwind base, scrollbar, drag region, prose-dark |
| `src/renderer/index.html` | 25 | Vite entry HTML with CSP |
| `src/renderer/main.tsx` | 15 | ReactDOM.createRoot mount |
| `src/renderer/App.tsx` | 165 | Root state machine, tab router, loading screen |
| `src/renderer/hooks/useAuth.ts` | 155 | Auth state, IPC listener, login/logout/BYOK |
| `src/renderer/hooks/useCaptureState.ts` | 67 | Capture start/stop, elapsed timer |
| `src/renderer/hooks/useTranscript.ts` | 72 | Interim/final segment accumulator |
| `src/renderer/components/TitleBar.tsx` | 83 | Frameless drag region, rec indicator |
| `src/renderer/components/LiveScribeTab.tsx` | 242 | Transcript feed, speaker badges, auto-scroll |
| `src/renderer/components/CopilotTab.tsx` | 509 | Chat UI, streaming, snap-context, paywall gates |
| `src/renderer/components/SettingsPanel.tsx` | 296 | BYOK key entry, login/logout, feature matrix |
| `supabase/config.toml` | 63 | Supabase CLI config, redirect URLs, OAuth |
| `supabase/functions/meeting-copilot-chat/index.ts` | 233 | Hosted AI streaming chat (Plus/Pro) |
| `supabase/functions/generate-summary/index.ts` | 228 | Executive summary generator (Plus/Pro) |
| `supabase/functions/sync-slack/index.ts` | 223 | Slack webhook relay (Pro only) |
| **Session 3 subtotal** | **2,499** | |
| **Project total** | **4,390** | |

### Open items going into Session 4
- [ ] `react-markdown` integration in `CopilotTab.tsx` — replace the manual mrkdwn formatter with proper Markdown rendering (code blocks, tables, lists)
- [ ] Deepgram token-broker Edge Function (`get-deepgram-token`) — issues short-lived tokens so the Deepgram key is never embedded in the binary
- [ ] `supabase/migrations/001_profiles.sql` — checked-in SQL migration file (currently the schema is documented in SETUP.md only)
- [ ] `src/renderer/components/OnboardingFlow.tsx` — first-run wizard that guides new FREE users to add their BYOK key
- [ ] Automated test scaffold: `vitest` for hooks, `playwright` for E2E capture flow
- [ ] Windows `%APPDATA%` path handling for `export:markdown` (currently uses `Documents` which maps correctly on macOS/Linux but may vary on Windows)
- [ ] In-app Slack webhook URL configuration UI (currently must be set directly in the Supabase DB or dashboard)

---

## Session 2 — 2026-07-02

### Summary
Documented the project's directory structure, full setup guide, and requirements. Created this `progress.md` tracking file.

### What was clarified / decided
- No new code was written this session; focus was documentation and orientation.
- Confirmed Node.js v22.13.0 + VS Code as the dev environment.
- Flagged that the Deepgram key **must not** be shipped embedded in the main process for a production release — a token-broker Supabase Edge Function should issue short-lived Deepgram tokens instead.
- Slack webhook URL is stored per-user in the `profiles` Supabase table (PRO only), not hardcoded.

### Files created / modified
| File | Action |
|---|---|
| `progress.md` | ✅ Created (this file) |

### Open items going into Session 3
- [ ] `package.json` + `tsconfig.json` + `vite.config.ts` + `electron-builder.yml` — build toolchain configs
- [ ] `renderer/index.html` — Vite entry HTML
- [ ] `renderer/main.tsx` — React root mount
- [ ] `renderer/App.tsx` — root state machine (tab routing, auth state, capture state)
- [ ] `renderer/components/LiveScribeTab.tsx` — transcript feed with speaker labels
- [ ] `renderer/components/CopilotTab.tsx` — chat UI with snap-context button
- [ ] `renderer/components/SettingsPanel.tsx` — BYOK key entry, login, logout
- [ ] `renderer/components/TitleBar.tsx` — frameless window drag region + controls
- [ ] `supabase/functions/meeting-copilot-chat/index.ts` — hosted AI Edge Function
- [ ] `supabase/functions/generate-summary/index.ts` — executive summary Edge Function
- [ ] `supabase/functions/sync-slack/index.ts` — Slack webhook relay Edge Function
- [ ] `.env.example` — environment variable template

---

## Session 1 — 2026-07-02

### Summary
Bootstrapped the entire PulseScribe project from the architecture specification. Produced the core engine layer: shared types, main process, both preload scripts, audio harvest renderer, AI routing service, and the first UI component.

### Architecture decisions made
- **3-process IPC contract** locked down in `src/shared/types.ts` using `IPC_CHANNELS` const object — no magic strings anywhere.
- **`safeStorage`** chosen for encrypting the BYOK key and session cache at rest (uses OS keychain on macOS/Windows, libsecret on Linux).
- **Hidden `BrowserWindow`** (`audioHarvestWindow`) used for system audio capture because `desktopCapturer.getSources()` and `getUserMedia` with `chromeMediaSource: 'desktop'` require a renderer context — they cannot run in the main process.
- **Token bucket throttle** (8 req / 60 s) applied client-side on the Free tier to prevent BYOK users from self-rate-limiting on Gemini's free quota during rapid chat in a live meeting.
- **Supabase `auth.setSession()`** used in the main process (not the renderer) so the access + refresh tokens never touch the renderer's JS heap after the deep-link exchange.
- **Tier column** (`'FREE' | 'PLUS' | 'PRO'`) read from `public.profiles` immediately after session exchange; this is the single source of truth for paywall gates.
- **`alwaysOnTop: 'screen-saver'`** level used so the panel floats above full-screen Google Meet / Zoom / Teams browser windows.
- **`setVisibleOnAllWorkspaces(true)`** ensures the panel survives macOS Space switching during a call.

### Files created
| File | Lines | Role |
|---|---|---|
| `src/shared/types.ts` | 119 | All shared TypeScript types + IPC channel name constants |
| `src/main/main.ts` | 875 | Electron main process — window, deep link, Supabase session, Deepgram WS, IPC handlers |
| `src/preload/preload.ts` | 90 | Context-isolated IPC bridge → `window.pulseAPI` |
| `src/preload/audioHarvestPreload.ts` | 33 | IPC bridge for the hidden audio harvest window |
| `src/renderer/audioHarvest.ts` | 192 | Mic + system audio mix, PCM downsampling, chunk relay to main |
| `src/renderer/audio-harvest.html` | 14 | HTML shell for the hidden harvest BrowserWindow |
| `src/renderer/services/aiService.ts` | 493 | AI routing: Gemini SSE, NIM SSE, Supabase Edge streaming, summary, Slack sync |
| `src/renderer/components/UpgradeModal.tsx` | 56 | Reusable paywall modal |
| `src/renderer/vite-env.d.ts` | 19 | Vite env + `window.pulseAPI` ambient types |
| **Total** | **1 891** | |

### Open items going into Session 2
- [x] Document directory structure and setup guide
- [x] Create `progress.md`
- [ ] All remaining renderer components and build configs (see Session 2 open items)

---

*Append new sessions above this line, oldest entries at the bottom.*
