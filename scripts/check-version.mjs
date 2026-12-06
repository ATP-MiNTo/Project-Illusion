import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const errors = [];

const version = readFileSync(`${root}VERSION`, 'utf8').trim();
if (!SEMVER.test(version)) errors.push(`VERSION "${version}" is not X.Y.Z.`);

const changelog = readFileSync(`${root}CHANGELOG.md`, 'utf8');
if (/^##\s*\[?unreleased/im.test(changelog)) {
  errors.push('CHANGELOG.md must not have an "Unreleased" section.');
}
const entries = [...changelog.matchAll(/^## \[([^\]]+)\] - (\d{4}-\d{2}-\d{2})$/gm)];
if (entries.length === 0) errors.push('CHANGELOG.md has no "## [X.Y.Z] - YYYY-MM-DD" entry.');
for (const m of entries) {
  if (!SEMVER.test(m[1] ?? '')) errors.push(`Changelog version "${m[1]}" is not X.Y.Z.`);
}
if (entries[0] && entries[0][1] !== version) {
  errors.push(`Top changelog entry ${entries[0][1]} does not equal VERSION ${version}.`);
}

function parse(v) {
  return (SEMVER.exec(v) ?? []).slice(1).map(Number);
}
function greater(a, b) {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

const baseIndex = process.argv.indexOf('--base');
if (baseIndex !== -1) {
  const base = process.argv[baseIndex + 1];
  if (!base) {
    errors.push('--base needs a git ref, for example --base origin/main.');
  } else {
    try {
      const baseVersion = execFileSync('git', ['show', `${base}:VERSION`], {
        cwd: root,
        encoding: 'utf8',
      }).trim();
      if (!greater(version, baseVersion)) {
        errors.push(`VERSION ${version} is not higher than ${baseVersion} on ${base}.`);
      }
    } catch {
      errors.push(`Could not read VERSION from ${base}.`);
    }
  }
}

if (errors.length > 0) {
  console.error(`version-check failed:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log(`version-check: ${version} is consistent.`);
