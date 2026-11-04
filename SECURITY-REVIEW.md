# PulseScribe Security Review

**Review date:** 2026-11-04
**Scope:** Desktop and web repositories
**Repositories:** [PulseScribe-desktop](https://github.com/Anos999/PulseScribe-desktop) · [PulseScribe-web](https://github.com/Anos999/PulseScribe-web)

## Summary

A source-level review found one medium access-control issue: users could reduce their own Free-tier usage counter. Migration `004_prevent_free_minutes_decrease.sql` adds a database trigger that rejects decreases. Apply this migration to the hosted Supabase database for the fix to take effect there; it was not applied remotely in this session. Both projects' latest npm audits report **0 critical**, **0 high**, **0 moderate**, and **0 low** package findings.

The security scan found no common live credential signatures in tracked files or Git history. Local `.env` files and Supabase CLI metadata are ignored and were not uploaded. The tracked `.env.example` files contain configuration templates, not the local environment files.

## Remediated findings

| Project | Finding | Change |
|---|---|---|
| Web | Critical Next.js/PostCSS dependency chain | Updated Next.js and `eslint-config-next` to 15.5.28 and pinned PostCSS to 8.5.32 across the dependency tree. |
| Desktop | Critical `tar` archive traversal and file-write advisories | Updated `electron-builder` to 26.18.0, which resolves the vulnerable packaging dependency. |
| Desktop | Critical Vitest/Tinypool code-execution advisories | Updated Vitest and `@vitest/coverage-v8` to 5.0.5 and Vite to 6.4.5. |
| Desktop | High-severity Electron advisories, including ASAR integrity, protocol, and IPC issues | Updated Electron to 45.2.1, the patched release offered by npm audit. The Electron tree no longer reports the affected `extract-zip` finding. |
| Desktop | Windows Electron Fuses were skipped during packaging | Updated the after-pack hook to recognize electron-builder's `windows` platform name. The Windows package now applies all configured fuses. |
| Web | High-severity TypeScript ESLint parser and `minimatch` advisories | Updated `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` to 8.72.1. The updated parser uses `minimatch` 10.2.6; npm audit no longer reports high-severity findings. |
| Desktop | Moderate `minimatch` denial-of-service advisory | Added a package override to use `minimatch` 11.0.4 throughout the desktop dependency tree. |
| Web | Moderate `minimatch` denial-of-service advisory | Added a package override to use `minimatch` 11.0.4 throughout the web dependency tree. Set the web Node.js engine requirement to `20.x || >=22`, matching `minimatch`'s declared engine range. |
| Web | Low `cookie` validation advisory via unused `@supabase/ssr` | Removed the unused `@supabase/ssr` dependency; no source files imported it, and both low-severity audit findings cleared. |
| Desktop | Medium — resettable Free-tier usage counter | Added `004_prevent_free_minutes_decrease.sql`, which rejects any update that would lower `free_minutes_used`. The migration must be applied to the hosted Supabase database to protect existing deployments. |

## Remaining high-severity dependency findings

None reported by `npm audit` after the updates above.

## Remaining moderate- and low-severity dependency findings

None reported by `npm audit` after the updates above.

## Verification

- Desktop and web production builds passed.
- Desktop and web TypeScript checks passed.
- Web lint completed with four existing type-import warnings.
- Desktop `npm audit`: **0 critical / 0 high / 0 moderate / 0 low**.
- Web `npm audit`: **0 critical / 0 high / 0 moderate / 0 low**.
- Windows portable and NSIS packages built with Electron 45.2.1; the after-pack log confirmed all configured Electron Fuses were applied.
- The desktop test command found no test files. The desktop lint script could not run because ESLint is not installed in that repository.
- Desktop typecheck and production build pass with the new migration present. The migration was not applied or tested against a local PostgreSQL instance because no local database runtime is available.

The web Dependabot alert list could not be queried with the available GitHub API credential (HTTP 403); local `npm audit` confirms the lockfile has no remaining findings.
