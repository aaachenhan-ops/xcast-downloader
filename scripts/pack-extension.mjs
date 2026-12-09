#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const EXT_DIR = path.join(ROOT, 'browser-extension');
const RELEASE_DIR = path.join(ROOT, 'release');

const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
const version = manifest.version || '1.0.0';
const outFile = path.join(RELEASE_DIR, `xcast-companion-extension-v${version}.zip`);

fs.mkdirSync(RELEASE_DIR, { recursive: true });
if (fs.existsSync(outFile)) {
  fs.rmSync(outFile, { force: true });
}

if (process.platform === 'win32') {
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path "${EXT_DIR}\\*" -DestinationPath "${outFile}" -Force`,
    ],
    { stdio: 'inherit' }
  );
} else {
  execFileSync('zip', ['-r', '-q', outFile, '.'], {
    cwd: EXT_DIR,
    stdio: 'inherit',
  });
}

const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`[pack:ext] Created ${outFile} (${sizeKb} KB)`);
