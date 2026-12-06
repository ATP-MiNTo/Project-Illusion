import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const LIMIT = 800 * 1024;
const errors = [];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

let files;
try {
  files = walk(dist);
} catch {
  console.error('bundle-check: dist/ is missing. Run pnpm build first.');
  process.exit(1);
}

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const entry = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)?.[1];
if (!entry) {
  errors.push('index.html has no module script.');
} else {
  const bytes = readFileSync(join(dist, entry));
  const gzipped = gzipSync(bytes).length;
  console.log(`bundle-check: entry ${entry} is ${(gzipped / 1024).toFixed(1)} kB gzipped.`);
  if (gzipped > LIMIT) errors.push(`Entry script is over 800 kB gzipped.`);
}

for (const file of files.filter((f) => f.endsWith('.js') || f.endsWith('.html'))) {
  if (readFileSync(file, 'utf8').includes('__PI_TEST_HOOKS__')) {
    errors.push(`${file} contains test hooks.`);
  }
}

if (errors.length > 0) {
  console.error(`bundle-check failed:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
