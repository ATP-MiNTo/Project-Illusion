import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cacheDir = join(root, '.start-cache');
const hashFile = join(cacheDir, 'source-hash');
const DEFAULT_PORT = 5173;

function fail(message) {
  console.error(`Project Illusion: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const options = { port: DEFAULT_PORT, browser: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-browser') {
      options.browser = false;
    } else if (arg === '--port') {
      const value = Number(argv[i + 1]);
      if (!Number.isInteger(value) || value < 1 || value > 65535) {
        fail('--port needs a whole number from 1 to 65535.');
      }
      options.port = value;
      i += 1;
    } else if (arg === '--') {
      continue;
    } else {
      fail(`unknown option ${arg}. Options: --port N, --no-browser.`);
    }
  }
  return options;
}

const SOURCE_ROOTS = ['apps', 'packages', 'services'];
const SOURCE_FILES = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'vite.config.ts',
  'VERSION',
];

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...listFiles(path));
    else out.push(path);
  }
  return out;
}

/** A hash of everything that goes into the build, so it rebuilds only when something changed. */
function sourceHash() {
  const hash = createHash('sha256');
  const files = [
    ...SOURCE_FILES.map((f) => join(root, f)).filter((f) => existsSync(f)),
    ...SOURCE_ROOTS.flatMap((d) => (existsSync(join(root, d)) ? listFiles(join(root, d)) : [])),
  ];
  for (const file of files) {
    hash.update(relative(root, file).replaceAll('\\', '/'));
    hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}

/**
 * How to run pnpm without a shell. Run through `pnpm start`, npm_execpath is pnpm's own script,
 * started by this Node. Only on Windows without it is pnpm.cmd used, through a shell, with fixed
 * arguments.
 */
function pnpmCommand(args) {
  const script = process.env.npm_execpath;
  if (script && /\.[cm]?js$/.test(script)) {
    return { command: process.execPath, args: [script, ...args], shell: false };
  }
  const windows = process.platform === 'win32';
  return { command: windows ? 'pnpm.cmd' : 'pnpm', args, shell: windows };
}

function runPnpm(args, stdio) {
  const run = pnpmCommand(args);
  return spawnSync(run.command, run.args, { cwd: root, stdio, shell: run.shell });
}

function pnpm(args) {
  if (runPnpm(args, 'inherit').status !== 0) fail(`pnpm ${args.join(' ')} failed.`);
}

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) fail(`Node 22 or newer is needed. This is ${process.version}.`);
if (runPnpm(['--version'], 'ignore').status !== 0) {
  fail('pnpm is not installed. Run "corepack enable" or see https://pnpm.io/installation.');
}

const options = parseArgs(process.argv.slice(2));
const hash = sourceHash();
const previous = existsSync(hashFile) ? readFileSync(hashFile, 'utf8').trim() : '';
const built = existsSync(join(root, 'dist', 'index.html'));

if (hash !== previous || !built) {
  console.log('Source changed. Installing and building...');
  pnpm(['install', '--frozen-lockfile', '--config.confirm-modules-purge=false']);
  pnpm(['build']);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(hashFile, hash);
} else {
  console.log('Build is up to date.');
}

const { preview } = await import('vite');
const server = await preview({
  root: join(root, 'apps', 'web'),
  configFile: join(root, 'vite.config.ts'),
  preview: { host: '127.0.0.1', port: options.port, strictPort: true, open: options.browser },
});
server.printUrls();
