# PulseScribe Security Review

**Review date:** 2026-11-02
**Scope:** Desktop and web repositories
**Repositories:** [PulseScribe-desktop](https://github.com/Anos999/PulseScribe-desktop) · [PulseScribe-web](https://github.com/Anos999/PulseScribe-web)

## Summary

A source-level review of the changes reported no exploitable vulnerabilities. A separate `npm audit` of the dependency lockfiles found vulnerable transitive and direct dependencies. The critical findings selected for remediation were patched; the latest audit reports **0 critical**, but still reports **5 high**, **30 moderate**, and **2 low** package findings across both projects.

The security scan found no common live credential signatures in tracked files or Git history. Local `.env` files and Supabase CLI metadata are ignored and were not uploaded. The tracked `.env.example` files contain configuration templates, not the local environment files.

## Remediated findings

| Project | Finding | Change |
|---|---|---|
| Web | Critical Next.js/PostCSS dependency chain | Updated Next.js and `eslint-config-next` to 15.5.28 and pinned PostCSS to 8.5.32 across the dependency tree. |
| Desktop | Critical `tar` archive traversal and file-write advisories | Updated `electron-builder` to 26.18.0, which resolves the vulnerable packaging dependency. |
| Desktop | Critical Vitest/Tinypool code-execution advisories | Updated Vitest and `@vitest/coverage-v8` to 5.0.5 and Vite to 6.4.5. |
| Desktop | Windows Electron Fuses were skipped during packaging | Updated the after-pack hook to recognize electron-builder's `windows` platform name. The Windows package now applies all configured fuses. |

## Remaining high-severity dependency findings

| Project | Package(s) | Finding |
|---|---|---|
| Desktop | `electron` 31.7.7 | Multiple Electron advisories, including ASAR integrity, protocol handling, IPC/context isolation, and other platform-specific issues. npm reports a major Electron upgrade as the available fix. |
| Desktop | `extract-zip` 2.0.1 | Archive symlink path traversal and arbitrary file writes in the Electron dependency tree. |
| Web | `@typescript-eslint/parser` 7.2.0; `@typescript-eslint/typescript-estree` 7.2.0 | High-severity ESLint/TypeScript parser dependency chain advisories. |
| Web | `minimatch` 3.1.5 | Regular-expression denial-of-service advisories in the lint/development dependency tree. |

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
- Windows portable and NSIS packages built; the after-pack log confirmed all configured Electron Fuses were applied.
- Web lint completed with four existing type-import warnings.
- The desktop test command found no test files. The desktop lint script could not run because ESLint is not installed in that repository.
- Latest audit totals: desktop **0 critical / 2 high / 15 moderate / 0 low**; web **0 critical / 3 high / 15 moderate / 2 low**.

The remaining high, moderate, and low findings were not changed in this remediation.
