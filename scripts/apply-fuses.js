#!/usr/bin/env node
/**
 * PulseScribe — Electron Fuses Post-Package Script  (Task 2)
 *
 * Run automatically after `electron-builder` packages the binary via the
 * `afterPack` hook in electron-builder.yml. Applies a strict set of Electron
 * Fuses to the packaged binary to prevent tampering, ASAR bypass, and
 * accidental Node.js exposure.
 *
 * Fuses applied:
 *   EnableEmbeddedAsarIntegrityValidation → true
 *     Electron verifies the ASAR header hash at startup. Any modification to
 *     the archive — including injecting extra files or patching JS — causes
 *     the app to refuse to launch. Critical for preventing runtime code injection.
 *
 *   OnlyLoadAppFromAsar → true
 *     Disables the ability to load app code from an unpacked directory by
 *     setting ELECTRON_ASAR_UNPACK_* env vars or --app-path flags. The app
 *     MUST run from within the .asar archive.
 *
 *   RunAsNode → false
 *     Prevents the Electron binary from being repurposed as a Node.js runtime
 *     via the ELECTRON_RUN_AS_NODE environment variable. Closes a common
 *     privilege-escalation vector on shared machines.
 *
 *   EnableNodeOptionsEnvironmentVariable → false
 *     Blocks NODE_OPTIONS from being used to inject --require or --import
 *     flags into the Electron process, which could be used to load arbitrary
 *     code before the app starts.
 *
 * Usage (called by electron-builder afterPack hook — see electron-builder.yml):
 *   node scripts/apply-fuses.js <path-to-app-binary>
 *
 * Can also be run manually:
 *   node scripts/apply-fuses.js "release/mac/PulseScribe.app"
 *   node scripts/apply-fuses.js "release/win-unpacked/PulseScribe.exe"
 */

'use strict';

const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
const path = require('path');
const fs = require('fs');

async function applyFuses(appPath) {
  if (!appPath) {
    console.error('[apply-fuses] ERROR: No app path provided.');
    console.error('Usage: node scripts/apply-fuses.js <path-to-app>');
    process.exit(1);
  }

  const resolvedPath = path.resolve(appPath);

  if (!fs.existsSync(resolvedPath)) {
    console.error(`[apply-fuses] ERROR: App path does not exist: ${resolvedPath}`);
    process.exit(1);
  }

  console.log(`[apply-fuses] Applying Electron Fuses to: ${resolvedPath}`);

  try {
    await flipFuses(resolvedPath, {
      version: FuseVersion.V1,

      // ── Anti-tampering: ASAR integrity check ──────────────────────────
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,

      // ── Force app to only load from ASAR archive ──────────────────────
      [FuseV1Options.OnlyLoadAppFromAsar]: true,

      // ── Prevent binary reuse as Node.js runtime ───────────────────────
      [FuseV1Options.RunAsNode]: false,

      // ── Block NODE_OPTIONS injection ──────────────────────────────────
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,

      // ── Additional hardening (safe defaults) ─────────────────────────
      // Keep cookie encryption enabled (default on, explicit for clarity)
      [FuseV1Options.EnableCookieEncryption]: true,

      // Disable Node.js CLI flags in the Electron process
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
    });

    console.log('[apply-fuses] ✓ All fuses applied successfully.');
    console.log('[apply-fuses] Applied configuration:');
    console.log('  EnableEmbeddedAsarIntegrityValidation → true');
    console.log('  OnlyLoadAppFromAsar                   → true');
    console.log('  RunAsNode                             → false');
    console.log('  EnableNodeOptionsEnvironmentVariable  → false');
    console.log('  EnableCookieEncryption                → true');
    console.log('  EnableNodeCliInspectArguments         → false');
  } catch (error) {
    console.error('[apply-fuses] ERROR applying fuses:', error.message);
    // Non-zero exit so electron-builder fails loudly rather than silently
    // shipping an unprotected binary.
    process.exit(1);
  }
}

// electron-builder afterPack passes the context as the first argument.
// When called directly (manual / CI), argv[2] is the app path.
const arg = process.argv[2];
applyFuses(arg).catch((err) => {
  console.error('[apply-fuses] Unhandled error:', err);
  process.exit(1);
});
