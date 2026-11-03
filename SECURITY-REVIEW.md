# PulseScribe Security Review

**Review date:** 2026-11-03
**Scope:** Desktop and web repositories
**Repositories:** [PulseScribe-desktop](https://github.com/Anos999/PulseScribe-desktop) · [PulseScribe-web](https://github.com/Anos999/PulseScribe-web)

## Summary

A source-level review of the changes reported no exploitable vulnerabilities. A separate `npm audit` of the dependency lockfiles found vulnerable transitive and direct dependencies. The selected critical and high-severity findings have been patched; the latest audit reports **0 critical**, **0 high**, **33 moderate**, and **2 low** package findings across both projects.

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

## Remaining high-severity dependency findings

None reported by `npm audit` after the updates above.

## Remaining moderate- and low-severity dependency findings

These are package-level findings reported by `npm audit`; transitive packages can appear because they depend on another affected package.

| Project | Severity | Affected packages |
|---|---|---|
| Desktop | Moderate (15) | `@electron/asar`, `@electron/universal`, `app-builder-lib`, `dir-compare`, `dmg-builder`, `ejs`, `electron-builder`, `electron-builder-squirrel-windows`, `electron-winstaller`, `filelist`, `glob`, `jake`, `minimatch`, `rimraf`, `temp` |
| Web | Moderate (15) | `@eslint-community/eslint-utils`, `@eslint/eslintrc`, `@humanwhocodes/config-array`, `@typescript-eslint/eslint-plugin`, `@typescript-eslint/type-utils`, `@typescript-eslint/utils`, `eslint`, `eslint-config-next`, `eslint-plugin-import`, `eslint-plugin-jsx-a11y`, `eslint-plugin-react`, `file-entry-cache`, `flat-cache`, `glob`, `rimraf` |
| Web | Low (2) | `@supabase/ssr`, `cookie` |

## Verification

- Desktop and web production builds passed.
- Desktop and web TypeScript checks passed.
- Web lint completed with four existing type-import warnings.
- Web `npm audit`: **0 critical / 0 high / 18 moderate / 2 low**.
- Windows portable and NSIS packages built with Electron 45.2.1; the after-pack log confirmed all configured Electron Fuses were applied.
- The desktop test command found no test files. The desktop lint script could not run because ESLint is not installed in that repository.
- Latest desktop audit totals: **0 critical / 0 high / 15 moderate / 0 low**.

The remaining moderate and low dependency findings were not changed in this remediation.
