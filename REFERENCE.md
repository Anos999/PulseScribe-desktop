# PulseScribe — Complete Developer Reference

> One file to open at the start of every dev session. Covers the full combined project: Electron desktop app + Next.js web storefront.

---

## 1. Complete Combined Directory Structure

```
pulsescribe/                                    ← Electron desktop app (root)
│
├── 📄 package.json                             ← deps, scripts (electron-vite based)
├── 📄 electron.vite.config.ts                  ← Unified build: main+preload (bytecode) + renderer
├── 📄 tsconfig.json / tsconfig.main.json / tsconfig.preload.json
├── 📄 tailwind.config.ts / postcss.config.js
├── 📄 electron-builder.yml                     ← Packaging + afterPack fuse hook
├── 📄 .env / .env.example
├── 📄 .gitignore
├── 📄 progress.md                              ← Session journal (auto-updated)
├── 📄 REFERENCE.md                             ← This file
├── 📄 SETUP.md                                 ← First-time setup guide
│
├── 📁 .github/workflows/
│   ├── release.yml                             ← Tag-triggered release pipeline
│   └── ci.yml                                  ← PR/push CI
│
├── 📁 build/
│   └── entitlements.mac.plist                  ← macOS mic + screen + network rights
│
├── 📁 scripts/
│   ├── apply-fuses.js                          ← Applies Electron Fuses to binary  [NEW]
│   └── afterPack.js                            ← electron-builder afterPack hook    [NEW]
│
├── 📁 src/
│   ├── 📁 shared/
│   │   └── types.ts                            ← All TS types + IPC_CHANNELS (incl. timer)
│   │
│   ├── 📁 main/
│   │   ├── main.ts                             ← Electron main process
│   │   └── usageTimer.ts                       ← 120-min timer + electron-store + Supabase sync [NEW]
│   │
│   ├── 📁 preload/
│   │   ├── preload.ts                          ← window.pulseAPI bridge (incl. timer methods)
│   │   └── audioHarvestPreload.ts
│   │
│   └── 📁 renderer/
│       ├── index.html / audio-harvest.html
│       ├── main.tsx / App.tsx                  ← App wires useUsageTimer + FreeTierPaywall
│       ├── index.css / vite-env.d.ts
│       ├── audioHarvest.ts
│       │
│       ├── 📁 services/
│       │   └── aiService.ts
│       │
│       ├── 📁 hooks/
│       │   ├── useAuth.ts
│       │   ├── useCaptureState.ts              ← Auto-stops on LIMIT_REACHED event
│       │   ├── useTranscript.ts
│       │   └── useUsageTimer.ts                ← IPC bridge for timer state  [NEW]
│       │
│       └── 📁 components/
│           ├── TitleBar.tsx
│           ├── OnboardingFlow.tsx
│           ├── LiveScribeTab.tsx               ← Record button disabled at limit
│           ├── CopilotTab.tsx
│           ├── SettingsPanel.tsx
│           ├── UpgradeModal.tsx
│           └── FreeTierPaywall.tsx             ← Full-screen paywall overlay + UsageBadge [NEW]
│
├── 📁 supabase/
│   ├── config.toml
│   ├── 📁 migrations/
│   │   ├── 001_profiles.sql                   ← profiles table, RLS, tier enum, trigger
│   │   ├── 002_stripe_customer_id.sql          ← legacy Stripe customer column
│   │   ├── 003_free_minutes_used.sql           ← free_minutes_used column  [NEW]
│   │   ├── 004_prevent_free_minutes_decrease.sql ← prevents client resets
│   │   ├── 005_razorpay_subscriptions.sql      ← server-only Razorpay subscription mapping
│   │   ├── 006_serialize_razorpay_webhooks.sql ← serializes webhook state updates
│   │   ├── 007_metered_deepgram_sessions.sql  ← server-authoritative transcription quota
│   │   ├── 008_serialize_razorpay_checkouts.sql ← prevents concurrent duplicate checkout creation
│   │   └── 009_razorpay_cancellation_state.sql ← tracks scheduled subscription cancellation
│   └── 📁 functions/
│       ├── get-deepgram-token/index.ts
│       ├── meeting-copilot-chat/index.ts
│       ├── generate-summary/index.ts
│       └── sync-slack/index.ts
│
├── 📁 deepgram-proxy/
│   ├── wrangler.toml
│   └── src/index.ts                            ← Authenticated metered Worker + Durable Object
│
└── 📁 tests/
    ├── unit/
    └── e2e/

─────────────────────────────────────────────────────────────────────────────

pulsescribe-web/                                ← Next.js web storefront (Vercel)
│
├── 📄 package.json / tsconfig.json / next.config.ts
├── 📄 tailwind.config.ts / postcss.config.js / vercel.json
├── 📄 .env / .env.example / .gitignore / .eslintrc.json
│
└── 📁 src/
    ├── 📁 app/
    │   ├── layout.tsx / globals.css / page.tsx  ← Root layout + landing page
    │   ├── 📁 auth/
    │   │   └── page.tsx                         ← Deep-link auth gateway + protocol redirect
    │   └── 📁 api/
    │       ├── webhook/slack/route.ts            ← PRO Slack relay (JWT + tier gate)
    │       ├── razorpay/subscriptions/route.ts   ← Authenticated Test Mode checkout creation
    │       ├── razorpay/webhook/route.ts         ← Signature-verified tier updates
    │       └── download/route.ts                 ← OS-aware download redirect proxy
    ├── 📁 components/landing/
    │   ├── Navbar.tsx / Footer.tsx
    │   ├── HeroSection.tsx                       ← Dynamic OS download button
    │   ├── FeaturesSection.tsx                   ← 8-card feature grid with tier badges
    │   ├── AntiBotSection.tsx                    ← Bot comparison table
    │   ├── PricingSection.tsx                    ← FREE / PLUS / PRO pricing cards
    │   ├── TrustShield.tsx                       ← SmartScreen + Gatekeeper accordion
    │   └── useOSDetection.ts                     ← navigator.userAgent hook → download URL
    ├── 📁 lib/
    │   ├── supabase.ts                           ← Browser + admin clients, JWT verifier
    │   └── slack.ts                              ← Markdown → Slack Block Kit converter
    ├── middleware.ts                              ← Edge: HSTS, bot guard, early auth check
    └── 📁 types/
        └── index.ts                              ← All shared web TypeScript types
```

**Totals:** Desktop and web files evolve independently; see the tree above for current major components.

---

## 2. Security Architecture (Sessions 8 additions)

### Task 1 — V8 Bytecode (Code Obfuscation)

| Process | Config | Output |
|---|---|---|
| Main (`main.ts`) | `build.bytecode: true` in `electron.vite.config.ts` | `dist/main/main.jsc` |
| Preload (`preload.ts`) | `build.bytecode: true` in preload config | `dist/preload/preload.jsc` |
| Renderer (React) | No bytecode — browser context | `dist/renderer/*.js` (standard) |

**Requirement:** Preload sandbox must be `false` (`sandbox: false` in `BrowserWindow` `webPreferences`). Already set in `main.ts` — bytecode-compiled preload loads via Node's `vm.Script`, incompatible with the renderer sandbox.

### Task 2 — Electron Fuses (Anti-Tampering)

Applied by `scripts/afterPack.js` automatically after every `electron-builder` run:

| Fuse | Value | Effect |
|---|---|---|
| `EnableEmbeddedAsarIntegrityValidation` | `true` | App refuses to launch if ASAR archive is modified |
| `OnlyLoadAppFromAsar` | `true` | Cannot load code from unpacked directories |
| `RunAsNode` | `false` | Binary cannot be used as a Node.js runtime |
| `EnableNodeOptionsEnvironmentVariable` | `false` | Blocks `NODE_OPTIONS=--require` injection |
| `EnableCookieEncryption` | `true` | Cookies encrypted at rest |
| `EnableNodeCliInspectArguments` | `false` | No `--inspect` port in production |

### Task 3 — 120-Minute Free Tier Timer

```
Meeting starts (START_CAPTURE IPC)
    │
    ▼
usageTimer.startTimer(mainWindow)
    │
    ├── setInterval every 60s
    │       └── store.set('minutes_used', n + 1)
    │               └── broadcastState() → MINUTES_TICK IPC → renderer
    │                       └── if n >= 120 → LIMIT_REACHED IPC + stopTimer()
    │
Meeting ends (STOP_CAPTURE IPC)
    │
    ├── stopTimer()
    └── syncToSupabase(accessToken)
            └── SELECT deepgram_free_minutes_used FROM profiles

The Cloudflare Worker meters the live WebSocket session and is the only writer
of `deepgram_free_minutes_used`. The desktop timer is only a local display;
clearing it cannot restore server-authorized transcription time.
```

**Enforcement:** The proxy validates the Supabase session, opens a single
metered session per account, and closes free-tier streams at 120 server-billed
minutes. The client cannot write the authoritative counter.

### Task 4 — UI Paywall Enforcement

```
useUsageTimer(tier)
    ├── Loads initial state from GET_MINUTES_USED IPC on mount
    ├── Subscribes to MINUTES_TICK broadcasts (updates every 60s)
    └── Subscribes to LIMIT_REACHED broadcast (fires once at 120min)

isLimitReached = (tier === 'FREE') && (minutesUsed >= 120)

If isLimitReached:
    ├── <FreeTierPaywall> overlay renders over entire app (z-50, inset-0)
    ├── Record button in LiveScribeTab disabled + replaced with locked state
    ├── useCaptureState auto-stops active capture via LIMIT_REACHED listener
    └── UsageBadge warns in toolbar at 90+ minutes (⚠️ 30m remaining)
```

---

## 3. Environment Variables (Complete)

### Desktop app (`.env` in project root)

| Variable | Used by | Required | Notes |
|---|---|---|---|
| `PULSESCRIBE_SUPABASE_URL` | `main.ts`, `usageTimer.ts` | ✅ | Embedded in packaged builds; public Supabase project URL |
| `PULSESCRIBE_SUPABASE_ANON_KEY` | `main.ts`, `usageTimer.ts` | ✅ | Embedded in packaged builds; public anon key constrained by RLS |
| `PULSESCRIBE_DEEPGRAM_PROXY_URL` | `main.ts` | ✅ | HTTPS URL of the metered Cloudflare Worker |
| `PULSESCRIBE_AUTH_BASE_URL` | `main.ts` | ✅ | HTTPS origin of the web Preview used for PKCE-bound desktop sign-in |
| `VITE_SUPABASE_FUNCTIONS_URL` | `aiService.ts` | ✅ | Same value, VITE_ prefix |
| `VITE_PULSESCRIBE_API_URL` | `FreeTierPaywall.tsx` | ✅ | Website origin for authenticated server-side subscription creation |

The GitHub release workflow requires `PULSESCRIBE_SUPABASE_URL`,
`PULSESCRIBE_SUPABASE_ANON_KEY`, `PULSESCRIBE_DEEPGRAM_PROXY_URL`, and
`VITE_SUPABASE_FUNCTIONS_URL` as repository Actions secrets. These are client
configuration, not credentials. The app does not require end users to set
these variables. Never include a Supabase service-role key or Deepgram API key
in a desktop build.

### Web app (`pulsescribe-web/.env`)

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public — safe in browser bundle |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public — constrained by RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | ❌ Server-only — never expose |
| `RAZORPAY_KEY_ID` | Test mode only; server-side |
| `RAZORPAY_KEY_SECRET` | ❌ Server-only; never expose or commit |
| `RAZORPAY_WEBHOOK_SECRET` | ❌ Server-only; webhook signature verification |
| `RAZORPAY_PLAN_ID_PLUS_MONTHLY` | Razorpay test Plan ID for monthly Plus |
| `RAZORPAY_PLAN_ID_PRO_MONTHLY` | Razorpay test Plan ID for monthly Pro |
| `NEXT_PUBLIC_GITHUB_OWNER/REPO/APP_VERSION` | For download button URLs |

### Supabase Edge Function secrets

```bash
supabase secrets set GROQ_API_KEY=your-groq-api-key
supabase secrets set GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID=...
supabase secrets set GOTRUE_EXTERNAL_GOOGLE_SECRET=...
```

---

## 4. All Commands

### Desktop app

```bash
# Development
npm run dev                    # electron-vite dev (HMR renderer + Electron)

# Build
npm run build                  # electron-vite build (all 3 processes)
npm run dist                   # build + electron-builder (applies Fuses via afterPack)
npm run dist:mac               # macOS only
npm run dist:win               # Windows only
npm run dist:linux             # Linux only

# Quality
npm run typecheck              # all 3 tsconfigs
npm run lint                   # ESLint zero-warning
npm run test                   # Vitest unit tests
npm run test:coverage          # With v8 coverage
npm run test:e2e               # Playwright E2E

# Manual fuse application (debugging)
node scripts/apply-fuses.js "release/mac/PulseScribe.app"
node scripts/apply-fuses.js "release/win-unpacked/PulseScribe.exe"
```

### Web app

```bash
cd pulsescribe-web
npm install
npm run dev                    # Next.js dev server (localhost:3000)
npm run build                  # Production build
npm run lint                   # ESLint
npm run typecheck              # tsc --noEmit
npx vercel --prod              # Deploy to Vercel
```

### Supabase

```bash
supabase login
supabase link --project-ref YOUR_REF
supabase db push               # applies all migrations in order
supabase functions deploy meeting-copilot-chat
supabase functions deploy generate-summary
supabase functions deploy sync-slack
supabase functions logs meeting-copilot-chat --tail
supabase secrets list
```

`get-deepgram-token` is retired. Deploy its HTTP 410 response only during the
coordinated cutover to the metered Deepgram proxy; this also stops older desktop
builds from transcribing.

### Git / Release

```bash
# Tag and release (triggers GitHub Actions)
git tag v1.0.0 && git push origin v1.0.0

# Pre-release
git tag v1.1.0-beta.1 && git push origin v1.1.0-beta.1
```

---

## 5. Database Migrations (run in order)

| File | What it does |
|---|---|
| `001_profiles.sql` | Creates `profiles` table, `user_tier` enum, RLS, `handle_new_user()` trigger, `admin_set_user_tier()` function |
| `002_stripe_customer_id.sql` | Legacy Stripe customer column; retained for existing databases |
| `003_free_minutes_used.sql` | Adds `free_minutes_used integer default 0` + non-negative constraint for timer sync |
| `004_prevent_free_minutes_decrease.sql` | Prevents authenticated clients from resetting their legacy usage counter |
| `005_razorpay_subscriptions.sql` | Creates the RLS-protected subscription mapping table used by server routes |
| `006_serialize_razorpay_webhooks.sql` | Serializes webhook state updates and atomically recalculates user tiers |
| `007_metered_deepgram_sessions.sql` | Adds server-owned usage totals and atomic session metering for the proxy |
| `008_serialize_razorpay_checkouts.sql` | Adds a short-lived per-account lock so concurrent requests cannot create duplicate Razorpay checkouts |
| `009_razorpay_cancellation_state.sql` | Records when a subscription is scheduled to stop renewing at period end |

```bash
# Apply all at once
supabase db push

# Or individually in the SQL editor (in order)
```

---

## 6. External APIs

| Service | Purpose | Free tier | Key location |
|---|---|---|---|
| Supabase | Auth, DB, Edge Functions | Yes | Dashboard → Settings → API |
| Deepgram | Real-time transcription | $200 credit | Cloudflare Worker secret |
| Cloudflare Workers | Authenticated, metered Deepgram WebSocket proxy | Free plan has daily limits | Worker secrets; never desktop config |
| Groq | Hosted AI chat + summaries (testing) | Free tier, rate-limited | `GROQ_API_KEY` Edge Function secret |
| Google Gemini | BYOK for FREE users | Yes (Flash) | User's machine, OS keychain |
| Nvidia NIM | BYOK alternative | 1k calls/mo | User's machine, OS keychain |
| Slack | PRO team sync | Free | `profiles.slack_webhook_url` (DB) |
| Google OAuth | Sign in | Free | Supabase Auth → Providers → Google |
| Razorpay | Test subscriptions, signed webhook tier management | No setup/monthly fee; transaction fees apply | Test credentials in web-server environment only |

---

## 7. Tier Feature Matrix

| Feature | FREE | PLUS | PRO |
|---|---|---|---|
| Real-time transcription | ✅ | ✅ | ✅ |
| Speaker labels [Me/Meeting] | ✅ | ✅ | ✅ |
| Copy raw transcript | ✅ | ✅ | ✅ |
| Meeting minutes limit | **120 min** | Unlimited | Unlimited |
| AI Copilot (BYOK) | ✅ Gemini/NIM | — | — |
| AI Copilot (Hosted) | ❌ | ✅ | ✅ |
| Executive Summary | ❌ | ✅ | ✅ |
| Advanced diarization | ❌ | ❌ | ✅ |
| Screen context snapshots | ❌ | ❌ | ✅ |
| Slack sync | ❌ | ❌ | ✅ |

Paid subscriptions can be scheduled to stop renewing at the end of the current
billing period from desktop Settings. Razorpay webhooks remain authoritative
for when paid access ends.

**Paywall layers (defence in depth):**
1. Main process: `START_CAPTURE` blocked if `getUsageState().isLimitReached`
2. Renderer: `<FreeTierPaywall>` overlay blocks all UI interaction
3. Renderer: `LiveScribeTab` Record button disabled
4. Renderer: `useCaptureState` auto-stops active capture on `LIMIT_REACHED`
5. Server: Every Supabase Edge Function re-checks `profiles.tier`
6. Server: `syncFromSupabase()` overwrites local store on login (prevents reset exploit)

---

## 8. Troubleshooting

### `electron-vite: command not found`
```bash
npm install   # installs electron-vite from devDependencies
```

### Bytecode build fails with "sandbox must be false"
Already set in `main.ts` `createMainWindow()` — `sandbox: false` is in `webPreferences`. If you see this in a new BrowserWindow, add `sandbox: false` to that window's preload config.

### Fuse application fails: "Expected binary not found"
The `afterPack.js` hook logs the expected path. Run `ls -la release/` to see what electron-builder actually named the output, then check that `productName` in `electron-builder.yml` matches the binary name.

### Timer not ticking in dev mode
The timer uses `60_000ms` intervals. In dev, call `window.pulseAPI.getMinutesUsed()` in the browser console to check the current state. Use `_devResetTimer()` (dev-only) by importing `usageTimer` directly in a test.

### FREE user bypasses limit by deleting userData
The local timer is display-only. The metered proxy checks the server-side
Supabase counter when authorizing each session, so clearing `userData` cannot
restore transcription time.

### Razorpay test subscription not updating tier
1. Apply Supabase migrations through `006_serialize_razorpay_webhooks.sql`.
2. Use Razorpay Dashboard **Test Mode** to create monthly Plus (₹799 INR) and Pro (₹1,999 INR) plans and configure their `plan_...` IDs in the web server environment. The server validates plan currency, amount, and interval.
3. Configure `RAZORPAY_KEY_ID` with an `rzp_test_...` key, plus the server-only key secret and test webhook secret. The subscription endpoint intentionally rejects live keys.
4. Configure the Test Mode webhook at `/api/razorpay/webhook` for `subscription.*` events and set its signing secret as `RAZORPAY_WEBHOOK_SECRET`.
5. Confirm the subscription has a configured plan ID and its signed webhook is processed. Tier access is granted only when Razorpay reports the subscription as `active`.

---

## 9. Development Checklist (pre-session)

```
□ .env populated with all required variables?
□ npm run dev starts without errors?
□ Supabase migrations applied through 005?
□ Edge Functions deployed?
□ Google OAuth redirect URLs include scribeglide://auth?
□ macOS: Microphone + Screen Recording permission granted?
□ npm run typecheck passes clean?
□ progress.md updated with this session's work?
```

---

## 10. Recommended Development Order (fresh start)

1. Copy `.env.example` → `.env`, fill all values
2. `npm install` (desktop) + `npm install` (web)
3. `supabase db push` — applies all migrations
4. `supabase functions deploy` — all 4 functions
5. `supabase secrets set` — all required secrets
6. Configure Google OAuth in Supabase + Google Cloud
7. `npm run dev` (desktop) — verify onboarding wizard appears
8. Add a free Gemini key, press Record, verify 60s timer tick in console
9. `cd pulsescribe-web && npm run dev` — verify landing page at localhost:3000
10. Configure Razorpay Test Mode plans, server-only credentials and subscription webhooks; verify `subscription.activated` updates the profile tier
11. `npm run dist` — verify Fuses are applied (check console output from afterPack)
12. `git tag v0.1.0 && git push origin v0.1.0` — verify CI pipeline runs end-to-end
