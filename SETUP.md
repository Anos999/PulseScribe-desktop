# PulseScribe — Setup Guide & Requirements

## 1. What exists right now (Session 1–2)

```
pulsescribe/
├── progress.md                          ← Development log (this project's journal)
├── SETUP.md                             ← This file
│
└── src/
    ├── shared/
    │   └── types.ts                     ← All TypeScript types + IPC channel constants
    │
    ├── main/
    │   └── main.ts                      ← Electron main process
    │                                      (window, deep-link, Supabase session,
    │                                       Deepgram WebSocket, IPC handlers,
    │                                       safeStorage encryption)
    │
    ├── preload/
    │   ├── preload.ts                   ← window.pulseAPI IPC bridge (main window)
    │   └── audioHarvestPreload.ts       ← IPC bridge for hidden audio window
    │
    └── renderer/
        ├── vite-env.d.ts                ← Vite env types + window.pulseAPI ambient decl
        ├── audio-harvest.html           ← HTML shell for hidden audio BrowserWindow
        ├── audioHarvest.ts              ← Mic + system audio mix → 16kHz PCM → main
        ├── services/
        │   └── aiService.ts             ← AI routing (Gemini / NIM / Supabase Edge)
        └── components/
            └── UpgradeModal.tsx         ← Reusable paywall upgrade modal
```

## 2. Full target directory structure (what will be built across all sessions)

```
pulsescribe/
├── progress.md
├── SETUP.md
├── package.json
├── tsconfig.json
├── tsconfig.main.json
├── tsconfig.preload.json
├── vite.config.ts
├── electron-builder.yml
├── tailwind.config.ts
├── postcss.config.js
├── .env                                 ← Never committed (gitignored)
├── .env.example                         ← Committed template
├── .gitignore
│
├── src/
│   ├── shared/
│   │   └── types.ts                     ✅ Done
│   │
│   ├── main/
│   │   └── main.ts                      ✅ Done
│   │
│   ├── preload/
│   │   ├── preload.ts                   ✅ Done
│   │   └── audioHarvestPreload.ts       ✅ Done
│   │
│   └── renderer/
│       ├── index.html                   ← Vite HTML entry point
│       ├── main.tsx                     ← ReactDOM.createRoot mount
│       ├── App.tsx                      ← Root state machine (tabs, auth, capture)
│       ├── index.css                    ← Tailwind base directives
│       ├── vite-env.d.ts                ✅ Done
│       ├── audio-harvest.html           ✅ Done
│       ├── audioHarvest.ts              ✅ Done
│       │
│       ├── services/
│       │   └── aiService.ts             ✅ Done
│       │
│       ├── hooks/
│       │   ├── useTranscript.ts         ← IPC listener → transcript segments state
│       │   ├── useAuth.ts               ← Auth state, login/logout, session restore
│       │   └── useCaptureState.ts       ← isCapturing, startCapture, stopCapture
│       │
│       └── components/
│           ├── TitleBar.tsx             ← Frameless drag region + min/close buttons
│           ├── UpgradeModal.tsx         ✅ Done
│           ├── SettingsPanel.tsx        ← BYOK key input, provider picker, login/logout
│           ├── LiveScribeTab.tsx        ← Auto-scroll transcript feed, speaker labels
│           └── CopilotTab.tsx           ← Chat UI, snap-context button, paywall gates
│
└── supabase/
    ├── config.toml                      ← Supabase CLI project config
    └── functions/
        ├── meeting-copilot-chat/
        │   └── index.ts                 ← Hosted AI chat Edge Function (Plus/Pro)
        ├── generate-summary/
        │   └── index.ts                 ← Executive summary Edge Function (Plus/Pro)
        └── sync-slack/
            └── index.ts                 ← Slack webhook relay Edge Function (Pro)
```

---

## 3. Prerequisites

| Tool | Required version | Check |
|---|---|---|
| Node.js | v22.13.0 (you have this ✅) | `node -v` |
| npm | v10+ (comes with Node 22) | `npm -v` |
| VS Code | Any recent version ✅ | — |
| Git | Any | `git --version` |
| Supabase CLI | Latest | `npx supabase --version` |

### Platform notes
- **macOS:** Needs Xcode Command Line Tools for native modules: `xcode-select --install`
- **Windows:** Needs `windows-build-tools` or Visual Studio Build Tools 2022 (C++ workload) for native Electron modules
- **Linux:** Needs `libasound2-dev` for audio: `sudo apt-get install libasound2-dev`

---

## 4. Step-by-step local setup

### Step 1 — Clone / initialise the project

```bash
# If starting fresh (no git repo yet):
cd /your/projects/folder
mkdir pulsescribe && cd pulsescribe
git init

# Copy all generated files from this session into this folder,
# then run the rest of the steps below.
```

### Step 2 — Create `package.json`

Create `package.json` in the project root with the following content:

```json
{
  "name": "pulsescribe",
  "version": "0.1.0",
  "description": "AI Meeting Assistant — desktop side-panel",
  "main": "dist/main/main.js",
  "scripts": {
    "dev": "concurrently \"npm run dev:vite\" \"npm run dev:electron\"",
    "dev:vite": "vite",
    "dev:electron": "wait-on http://localhost:5173 && tsc -p tsconfig.main.json && electron .",
    "build": "npm run build:vite && npm run build:electron",
    "build:vite": "vite build",
    "build:electron": "tsc -p tsconfig.main.json && tsc -p tsconfig.preload.json",
    "dist": "npm run build && electron-builder",
    "lint": "eslint src --ext .ts,.tsx"
  },
  "dependencies": {
    "@supabase/supabase-js": "^2.43.4",
    "ws": "^8.17.1"
  },
  "devDependencies": {
    "@types/node": "^20.14.2",
    "@types/react": "^18.3.3",
    "@types/react-dom": "^18.3.0",
    "@types/ws": "^8.5.10",
    "@vitejs/plugin-react": "^4.3.1",
    "autoprefixer": "^10.4.19",
    "concurrently": "^8.2.2",
    "electron": "^31.0.2",
    "electron-builder": "^24.13.3",
    "postcss": "^8.4.38",
    "tailwindcss": "^3.4.4",
    "typescript": "^5.4.5",
    "vite": "^5.3.1",
    "vite-plugin-electron": "^0.28.7",
    "wait-on": "^7.2.0"
  }
}
```

### Step 3 — Create `tsconfig.json` (renderer — Vite)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitReturns": true,
    "exactOptionalPropertyTypes": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "baseUrl": ".",
    "paths": {
      "@shared/*": ["src/shared/*"]
    }
  },
  "include": ["src/renderer/**/*", "src/shared/**/*"]
}
```

### Step 4 — Create `tsconfig.main.json` (Electron main process)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "CommonJS",
    "moduleResolution": "node",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitReturns": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "outDir": "dist/main",
    "rootDir": "src"
  },
  "include": ["src/main/**/*", "src/shared/**/*"]
}
```

### Step 5 — Create `tsconfig.preload.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM"],
    "module": "CommonJS",
    "moduleResolution": "node",
    "strict": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "outDir": "dist/preload",
    "rootDir": "src"
  },
  "include": ["src/preload/**/*", "src/shared/**/*"]
}
```

### Step 6 — Create `vite.config.ts`

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'src/renderer/index.html'),
        audioHarvest: path.resolve(__dirname, 'src/renderer/audio-harvest.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
```

### Step 7 — Create `tailwind.config.ts`

```ts
import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      colors: {
        surface: '#191919',
        panel: '#212121',
        border: 'rgba(255,255,255,0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
```

### Step 8 — Create `postcss.config.js`

```js
export default {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
};
```

### Step 9 — Create `electron-builder.yml`

```yaml
appId: com.pulsescribe.app
productName: PulseScribe
directories:
  output: release
files:
  - dist/**/*
  - package.json
mac:
  category: public.app-category.productivity
  target:
    - target: dmg
      arch: [x64, arm64]
  entitlements: build/entitlements.mac.plist
  entitlementsInherit: build/entitlements.mac.plist
  hardenedRuntime: true
win:
  target:
    - target: nsis
      arch: [x64]
linux:
  target:
    - target: AppImage
      arch: [x64]
protocols:
  - name: PulseScribe Auth
    schemes:
      - scribeglide
```

### Step 10 — Create `.env` (never commit this file)

```bash
# Supabase public client config — embedded into packaged builds
PULSESCRIBE_SUPABASE_URL=https://your-project-ref.supabase.co
PULSESCRIBE_SUPABASE_ANON_KEY=your-supabase-anon-key-here
PULSESCRIBE_DEEPGRAM_PROXY_URL=https://your-worker.workers.dev
PULSESCRIBE_AUTH_BASE_URL=https://pulsescribe-web-git-main-anos999.vercel.app

# Vite renderer — must be prefixed VITE_ to be inlined at build time
VITE_SUPABASE_FUNCTIONS_URL=https://your-project-ref.supabase.co/functions/v1
VITE_PULSESCRIBE_API_URL=https://pulsescribe-web-git-main-anos999.vercel.app
```

For GitHub releases, configure the repository Actions secrets
`PULSESCRIBE_SUPABASE_URL`, `PULSESCRIBE_SUPABASE_ANON_KEY`,
`PULSESCRIBE_DEEPGRAM_PROXY_URL`, and `VITE_SUPABASE_FUNCTIONS_URL`.
The release workflow embeds these public client values into the app and stops
if any are missing. End users do not need to configure Windows environment
variables. The Supabase anon key is designed for public clients; never use the
service-role key here.

Release binaries are published to the public, releases-only repository
`Anos999/PulseScribe-releases`; it contains only its README, releases, and
installer assets. The application source repositories are public. Add the
desktop repository Actions secret `PULSESCRIBE_RELEASES_REPO_TOKEN` using a
fine-grained token with Contents read/write access limited to the releases
repository.

### Step 11 — Create `.env.example` (safe to commit)

```bash
PULSESCRIBE_SUPABASE_URL=https://xxxxxxxxxxxxxxxxxxxx.supabase.co
PULSESCRIBE_SUPABASE_ANON_KEY=
PULSESCRIBE_DEEPGRAM_PROXY_URL=https://your-worker.workers.dev
PULSESCRIBE_AUTH_BASE_URL=https://pulsescribe-web-git-main-anos999.vercel.app
VITE_SUPABASE_FUNCTIONS_URL=https://xxxxxxxxxxxxxxxxxxxx.supabase.co/functions/v1
```

### Step 12 — Create `.gitignore`

```
node_modules/
dist/
release/
.env
*.cache.enc
*.key.enc
```

### Step 13 — Create `src/renderer/index.css`

```css
@tailwind base;
@tailwind components;
@tailwind utilities;

@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap');

* {
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}

body {
  margin: 0;
  background: #191919;
  color: white;
  font-family: 'Inter', system-ui, sans-serif;
  overflow: hidden;
  user-select: none;
}

/* Custom scrollbar for the transcript and chat feeds */
::-webkit-scrollbar { width: 4px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.15); border-radius: 2px; }
::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.25); }
```

### Step 14 — Install dependencies

```bash
npm install
```

### Step 15 — Run in development mode

```bash
npm run dev
```

This runs Vite's dev server on port 5173 and launches Electron pointing at it. Hot-module replacement works in the renderer; changes to the main process require a restart.

### Step 16 — Build for production

```bash
npm run dist
```

Output goes to `release/`. macOS produces a `.dmg`, Windows an NSIS installer, Linux an AppImage.

---

## 5. Supabase project setup

### 5.1 — Create the project
1. Go to https://supabase.com and create a new project.
2. Copy the **Project URL** and **anon/public key** into your `.env`.

### 5.2 — Create the `profiles` table

Run this in the Supabase SQL editor:

```sql
create type user_tier as enum ('FREE', 'PLUS', 'PRO');

create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  tier         user_tier not null default 'FREE',
  slack_webhook_url text,
  created_at   timestamptz not null default now()
);

-- Row Level Security: users can only read their own row.
alter table public.profiles enable row level security;

create policy "Users can view own profile"
  on public.profiles for select
  using (auth.uid() = id);

-- Auto-create a FREE profile row on every new sign-up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, tier)
  values (new.id, new.email, 'FREE');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();
```

### 5.3 — Enable Google OAuth
1. In Supabase Dashboard → Authentication → Providers → Google → enable it.
2. Add `scribeglide://auth` to the **Redirect URLs** allowlist.
3. Set up a Google Cloud OAuth 2.0 client and paste the Client ID + Secret in.

### 5.4 — Deploy Edge Functions

```bash
npx supabase login
npx supabase link --project-ref your-project-ref
npx supabase functions deploy meeting-copilot-chat
npx supabase functions deploy generate-summary
npx supabase functions deploy sync-slack
```

Set secrets for the Edge Functions:
```bash
npx supabase secrets set GROQ_API_KEY=your-groq-api-key # hosted AI for testing
```

The retired `get-deepgram-token` endpoint must return HTTP 410 for strict
server-side enforcement. Deploy that disabled function only as part of the
proxy cutover below: it prevents old desktop builds from bypassing metering,
but also prevents those builds from transcribing.

### Metered Deepgram WebSocket proxy

The desktop sends audio through a Cloudflare Worker and Durable Object before
it reaches Deepgram. The proxy authenticates the Supabase session, allows one
active transcription session per account, and closes free-tier streams at the
server-metered 120-minute limit. Audio therefore passes through Cloudflare as
well as Deepgram; disclose this in the product privacy information before
shipping.

1. Apply `supabase/migrations/007_metered_deepgram_sessions.sql` to the linked
   Supabase project (`npx supabase db push`).
2. Create a least-privilege Deepgram API key that can perform transcription.
   Do not grant project or API-key management permissions.
3. From `deepgram-proxy`, install Wrangler and authenticate:
   ```bash
   npm install
   npx wrangler login
   ```
4. Set the Worker secrets from the proxy directory. Enter each value at the
   prompt; do not put secret values in source or commit them:
   ```bash
   npx wrangler secret put SUPABASE_ANON_KEY
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   npx wrangler secret put DEEPGRAM_API_KEY
   ```
   Set `SUPABASE_URL` in `deepgram-proxy/wrangler.toml` to the linked project's
   HTTPS base URL before deploying; this URL is public configuration.
5. Deploy and note the resulting `workers.dev` URL:
   ```bash
   npm run deploy
   ```
   Set `PULSESCRIBE_DEEPGRAM_PROXY_URL` to that HTTPS URL in local desktop
   builds and in the desktop repository's GitHub Actions secrets.
6. As a coordinated cutover, deploy the disabled `get-deepgram-token` function
   and release the updated desktop app. Older desktop builds will stop
   transcribing when the endpoint is disabled. Until it is disabled, old builds
   can still bypass metering. Remove the old Deepgram key and project ID from
   Supabase secrets once no other function uses them.
7. Test a free account at the quota boundary, a PLUS/PRO account, a rejected
   second simultaneous session, provider disconnects, and app shutdown. Verify
   `profiles.deepgram_free_minutes_used` increments only from proxy calls.

Cloudflare Durable Objects have plan-specific request and compute limits.
Review current Cloudflare pricing and limits before launch; reaching a plan
limit can make transcription fail.

Copilot chat and executive summaries use Groq's OpenAI-compatible API and the
`qwen/qwen3.8-27b` model. A Groq free-tier key is suitable for development and
testing, but quotas are rate-limited and are not a production availability
guarantee. Groq states that inference data is not retained by default, though
data may be retained for up to 30 days for reliability or abuse investigations
unless Zero Data Retention is enabled. Review [Groq's data controls](https://console.groq.com/docs/your-data)
before sending meeting transcripts. Keep `GROQ_API_KEY` only in Supabase Edge
Function Secrets; never put it in the desktop app or website environment.

PulseScribe Premium purchases only control the user's PulseScribe subscription
tier; they do not create or fund an AI provider key. For production, PulseScribe
must fund provider usage with a server-side key and enforce limits, or offer a
bring-your-own-key flow.

### Razorpay subscription testing (test mode only)

The Stripe checkout integration has been replaced with a Razorpay subscription
flow that deliberately accepts only Razorpay Test Mode API keys. No live
payments can be started by this code.

1. In Razorpay Dashboard, switch to **Test Mode** and create monthly Plus and
   Pro plans for **INR 799** and **INR 1,999** per month. Copy their `plan_...` IDs.
   The integration checks the plan currency, amount and monthly interval before
   creating a subscription.
2. Set these server-only variables in the web app's local `.env` or Vercel
   Preview environment: `RAZORPAY_KEY_ID` (`rzp_test_...`),
   `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`,
   `RAZORPAY_PLAN_ID_PLUS_MONTHLY`, and `RAZORPAY_PLAN_ID_PRO_MONTHLY`.
   Never place the key secret or webhook secret in the desktop app or commit
   them to the repository.
3. Configure a Test Mode webhook at
   `https://pulsescribe.app/api/razorpay/webhook` for subscription events
   (`subscription.authenticated`, `subscription.activated`,
   `subscription.charged`, `subscription.updated`, `subscription.pending`,
   `subscription.halted`, `subscription.cancelled`, `subscription.paused`,
   `subscription.resumed`, and `subscription.completed`). Put its signing
   secret in `RAZORPAY_WEBHOOK_SECRET`.
4. Apply Supabase migrations through
   `009_razorpay_cancellation_state.sql`. Use a test Supabase project for
   payment flow testing. Migrations 005 and 006 create Razorpay subscription
   storage and serialized webhook processing; migration 007 adds server-metered
   transcription sessions; migration 008 serializes checkout creation per
   account; migration 009 stores cancellation-at-period-end state for
   self-service subscription management.
5. Set `VITE_PULSESCRIBE_API_URL` to the web app origin when building the
   desktop app. For local integration testing, use `http://localhost:3000`
   and run the web app locally with the same test environment variables.
6. Sign in to the desktop app, start a test subscription, and verify that the
   webhook updates `profiles.tier` only after Razorpay reports `active`.

Paid users can stop renewal from **Settings → Subscription renewal** in the
desktop app. Cancellation is scheduled for the end of the current billing
period, so access remains active until Razorpay confirms the subscription is
cancelled. Deploy web changes and apply migration 009 before distributing the
desktop build that exposes this control.

The desktop sends only the authenticated Supabase access token and selected
tier to the server. The server chooses the configured plan ID, creates the
subscription with a server-derived user reference, and returns a Razorpay
hosted checkout URL. Webhook signatures are verified against the raw body, and
the latest subscription status is fetched from Razorpay before changing a
profile's tier. Live-mode keys remain intentionally unsupported until the
test flow and account eligibility have been verified.

---

## 6. External API accounts you need

| Service | Purpose | Free tier? | Where to get it |
|---|---|---|---|
| Supabase | Auth + profiles DB + Edge Functions | Yes (generous) | https://supabase.com |
| Deepgram | Real-time transcription (nova-2) | $200 credit on signup | https://console.deepgram.com |
| Groq | Hosted Copilot + summaries for testing | Free tier, rate-limited | https://console.groq.com/keys |
| Google Gemini | BYOK AI for Free tier users | Yes (Flash model) | https://aistudio.google.com/app/apikey |
| Nvidia NIM | BYOK AI alternative for Free tier | Yes (limited) | https://build.nvidia.com |

---

## 7. macOS-specific: protocol handler on first launch

On macOS, the `scribeglide://` protocol is registered with the OS when the packaged app is first opened. In dev mode, register it manually once:

```bash
# From the project root, after npm install:
node -e "const { execSync } = require('child_process'); execSync('npx electron . --register-protocol-only', { stdio: 'inherit' });"
```

Or simply launch the app once with `npm run dev` and navigate to `scribeglide://auth?refresh_token=test` in a browser — the OS will ask which app to open it with.

---

## 8. Windows-specific: protocol handler

On Windows, the protocol is registered in the registry automatically by `app.setAsDefaultProtocolClient()` when the app runs. No additional steps needed during development. For production, the NSIS installer handles it.

---

## 9. Key security notes for production

1. **Never ship a Deepgram key in the binary.** The desktop connects to the authenticated metered Cloudflare Worker. Keep the Deepgram API key and Supabase service-role key only in Worker secrets. The legacy `get-deepgram-token` function returns HTTP 410.

2. **The Supabase anon key is safe to ship.** It is designed to be public and is constrained by Row Level Security policies. Do not confuse it with the service-role key (which must never leave the server).

3. **`safeStorage`** encrypts at rest using the OS keychain (Keychain on macOS, DPAPI on Windows, libsecret on Linux). The `.enc` files in `userData` are useless without the OS user's credentials.

---

## 10. VS Code recommended extensions

Add a `.vscode/extensions.json`:

```json
{
  "recommendations": [
    "dbaeumer.vscode-eslint",
    "esbenp.prettier-vscode",
    "bradlc.vscode-tailwindcss",
    "ms-vscode.vscode-typescript-next",
    "GraphQL.vscode-graphql-syntax"
  ]
}
```
