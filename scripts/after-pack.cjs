const { execFileSync } = require('node:child_process');
const path = require('node:path');

/**
 * electron-builder afterPack hook:
 * On macOS when no Apple Developer ID certificate is configured (ad-hoc / open-source builds),
 * deep ad-hoc signing guarantees Apple Silicon (arm64) accepts the packaged .app inside DMG/ZIP
 * after users clear quarantine with `xattr -cr /Applications/XCast.app`.
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  const hasCert = Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
  if (hasCert && process.env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false') {
    console.log('[afterPack] Official Apple certificate detected; skipping ad-hoc sign.');
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  console.log(`[afterPack] Ad-hoc deep signing ${appPath} ...`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit',
  });
};
