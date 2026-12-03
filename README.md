# PulseScribe Desktop

PulseScribe Desktop is an Electron meeting assistant with live transcription,
AI summaries, and optional paid plans. Authentication and subscription
services are provided by the companion
[PulseScribe Web application](https://github.com/Anos999/PulseScribe-web).

## Requirements

- Node.js 22.13 or later
- npm
- A Supabase test project
- Platform build prerequisites for Electron native modules (see [SETUP.md](SETUP.md))

## Install and run

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

Set these local values in `.env` before running or building:

```dotenv
PULSESCRIBE_SUPABASE_URL=https://your-test-project.supabase.co
PULSESCRIBE_SUPABASE_ANON_KEY=your-public-anon-key
PULSESCRIBE_DEEPGRAM_PROXY_URL=https://your-test-worker.example
PULSESCRIBE_AUTH_BASE_URL=https://pulsescribe-web-git-main-anos999.vercel.app
VITE_SUPABASE_FUNCTIONS_URL=https://your-test-project.supabase.co/functions/v1
VITE_PULSESCRIBE_API_URL=https://pulsescribe-web-git-main-anos999.vercel.app
```

The Supabase URL and anon key are public client configuration. Do not put a
Supabase service-role key, Razorpay secret, Deepgram provider key, or other
server credential in this desktop app or its build environment. `.env` is
gitignored.

## Secure sign-in

Desktop sign-in uses a PKCE-bound, single-use code that expires after two
minutes. The verifier stays in the desktop process; session tokens are never
placed in the `scribeglide://` URL. The server-side web API stores the handoff
temporarily in Supabase and atomically deletes it on redemption.

Before testing sign-in:

1. Configure the web app's Preview environment with the test Supabase URL,
   anon key, and server-only `SUPABASE_SERVICE_ROLE_KEY`.
2. Apply the Supabase migrations from `supabase/migrations` to the **test**
   project, including `010_desktop_auth_handoffs.sql`.
3. Allow the web Preview URL ending in `/auth` in Supabase Auth redirect URLs.
   For local development, set `PULSESCRIBE_AUTH_BASE_URL=http://localhost:3000`
   and allow `http://localhost:3000/auth`.
4. Run the companion web app locally or use its Vercel Preview URL.

The packaged app defaults to the stable Vercel Preview branch URL shown above.
Set `PULSESCRIBE_AUTH_BASE_URL` when building if the testing Preview URL changes.
Do not point test builds at a live production site.

## Build and checks

```powershell
npm run typecheck
npm test
npm run lint
npm run build
npm run dist
```

For detailed architecture, environment, and platform setup notes, see
[SETUP.md](SETUP.md) and [REFERENCE.md](REFERENCE.md).
