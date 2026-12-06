import { execFileSync } from 'node:child_process';

// Fails when two tracked paths differ only by letter case, which breaks on macOS and Windows.
const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  encoding: 'utf8',
});
const seen = new Map();
const clashes = [];
for (const path of out.split('\0').filter(Boolean)) {
  const key = path.toLowerCase();
  const other = seen.get(key);
  if (other !== undefined && other !== path) clashes.push(`${other} and ${path}`);
  else seen.set(key, path);
}
if (clashes.length > 0) {
  console.error(`paths-check: paths that differ only by letter case:\n  ${clashes.join('\n  ')}`);
  process.exit(1);
}
console.log(`paths-check: ${seen.size} paths, no case clashes.`);
