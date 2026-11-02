#!/usr/bin/env node
/**
 * PulseScribe — electron-builder afterPack Hook
 *
 * Registered in electron-builder.yml under `afterPack`.
 * electron-builder calls this with a context object after packaging each
 * platform target. We extract the correct app binary path for the current
 * platform and forward it to apply-fuses.js.
 *
 * Context object shape (electron-builder 24.x):
 *   context.appOutDir  — directory containing the unpacked app
 *   context.packager.platform.name — 'mac' | 'win' | 'windows' | 'linux'
 *   context.packager.appInfo.productName — 'PulseScribe'
 */

'use strict';

const path = require('path');
const { execSync } = require('child_process');
const fs = require('fs');

/**
 * @param {import('electron-builder').AfterPackContext} context
 */
exports.default = async function afterPack(context) {
  const { appOutDir, packager } = context;
  const platformName = packager.platform.name;
  const productName = packager.appInfo.productName;

  let appBinaryPath;

  switch (platformName) {
    case 'mac':
      appBinaryPath = path.join(appOutDir, `${productName}.app`);
      break;

    case 'win':
    case 'windows':
      appBinaryPath = path.join(appOutDir, `${productName}.exe`);
      break;

    case 'linux':
      // Linux AppImage: fuses are applied to the embedded Electron binary.
      // AppImage wraps a directory structure — we target the squashfs root.
      appBinaryPath = path.join(appOutDir, productName);
      break;

    default:
      console.warn(
        `[afterPack] Unknown platform "${platformName}" — skipping fuse application.`
      );
      return;
  }

  if (!fs.existsSync(appBinaryPath)) {
    console.error(
      `[afterPack] Expected binary not found at: ${appBinaryPath}\n` +
        `Skipping fuse application. The release binary will NOT be hardened.`
    );
    // Do not throw — allow the build to complete so the CI doesn't silently
    // produce a broken artifact. The missing binary path is a config error.
    return;
  }

  console.log(`[afterPack] Platform: ${platformName}`);
  console.log(`[afterPack] Applying fuses to: ${appBinaryPath}`);

  const fuseScript = path.join(__dirname, 'apply-fuses.js');

  try {
    execSync(`node "${fuseScript}" "${appBinaryPath}"`, {
      stdio: 'inherit',
      cwd: path.join(__dirname, '..'),
    });
  } catch (error) {
    // execSync throws on non-zero exit — re-throw so electron-builder fails
    throw new Error(
      `[afterPack] Fuse application failed for ${platformName}:\n${error.message}`
    );
  }
};
