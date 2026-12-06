import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const errors = [];

const HEADINGS = [
  'Purpose',
  'Data model',
  'Code map',
  'Key flows',
  'Outside calls',
  'Rules and invariants',
  'Tests',
  'Known gaps and decisions',
];
const STATUS = /^Status: (Built|Partial|Not built)\./m;

const read = (path) => readFileSync(path, 'utf8');

function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, '')
    .replaceAll(/\s/g, '-');
}

function anchors(text) {
  const withoutCode = text.replaceAll(/```[\s\S]*?```/g, '');
  return new Set([...withoutCode.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => slug(m[1] ?? '')));
}

function checkLinks(file) {
  const text = read(file)
    .replaceAll(/```[\s\S]*?```/g, '')
    .replaceAll(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = m[1] ?? '';
    if (/^[a-z]+:/i.test(target)) continue;
    const [path, hash] = target.split('#');
    const resolved = path ? resolve(dirname(file), path) : file;
    const name = relative(root, file);
    if (!existsSync(resolved)) {
      errors.push(`${name}: link to missing file ${target}`);
    } else if (hash && resolved.endsWith('.md') && !anchors(read(resolved)).has(hash)) {
      errors.push(`${name}: link to missing heading ${target}`);
    }
  }
}

const featuresDir = join(root, 'docs', 'features');
const featureDocs = readdirSync(featuresDir).filter((f) => f.endsWith('.md') && f !== 'README.md');
const statuses = new Map();

for (const name of featureDocs) {
  const file = join(featuresDir, name);
  const text = read(file);
  const h2 = [...text.replaceAll(/```[\s\S]*?```/g, '').matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  if (JSON.stringify(h2) !== JSON.stringify(HEADINGS)) {
    errors.push(`docs/features/${name}: headings must be, in order: ${HEADINGS.join(', ')}.`);
  }
  const status = STATUS.exec(text);
  if (!status) errors.push(`docs/features/${name}: missing a valid "Status:" line.`);
  else statuses.set(name, status[1]);
}

const architecture = read(join(root, 'docs', 'architecture.md'));
for (const [name, status] of statuses) {
  const row = architecture
    .split('\n')
    .find((l) => l.startsWith('|') && l.includes(`(features/${name})`));
  if (!row) errors.push(`docs/architecture.md: no index row for ${name}.`);
  else if (!new RegExp(`\\|\\s*${status}\\s*\\|\\s*$`).test(row)) {
    errors.push(`docs/architecture.md: index status for ${name} is not "${status}".`);
  }
}
for (const m of architecture.matchAll(/\(features\/([^)]+\.md)\)/g)) {
  if (!statuses.has(m[1])) errors.push(`docs/architecture.md: index row for unknown doc ${m[1]}.`);
}

const markdown = [
  join(root, 'README.md'),
  join(root, 'CLAUDE.md'),
  join(root, 'CHANGELOG.md'),
  ...readdirSync(join(root, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(root, 'docs', f)),
  ...readdirSync(join(root, 'docs', 'plans')).map((f) => join(root, 'docs', 'plans', f)),
  ...featureDocs.map((f) => join(featuresDir, f)),
  join(featuresDir, 'README.md'),
];
for (const file of markdown) checkLinks(file);

if (errors.length > 0) {
  console.error(`docs-check failed:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `docs-check: ${featureDocs.length} feature docs and ${markdown.length} files are consistent.`,
);
