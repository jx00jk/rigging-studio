// Runs every browser check in this folder against the app.
//   npm run test:browser
// Starts a local static server for the repo (unless RIG_URL is set), runs each *.browser.mjs file in
// its own process, and exits non-zero if any check fails. Needs Chromium through Playwright.
import { spawn } from 'child_process';
import { readdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { loadPlaywright, SkipError } from './harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const PORT = 8790;

try { loadPlaywright(); } catch (e) {
  if (e instanceof SkipError) {
    console.log(`SKIPPED: ${e.message}`);
    process.exit(0);
  }
  throw e;
}

let server = null;
if (!process.env.RIG_URL) {
  server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: repo, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 1500));
}

const files = readdirSync(here).filter((f) => f.endsWith('.browser.mjs')).sort();
let failed = 0;
try {
  for (const f of files) {
    const ok = await new Promise((resolve) => {
      const child = spawn(process.execPath, [join(here, f)], { stdio: 'inherit', env: process.env });
      child.on('exit', (code) => resolve(code === 0));
    });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${f}`);
    if (!ok) failed++;
  }
} finally {
  if (server) server.kill();
}
console.log(`${files.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
