import { fileURLToPath } from 'node:url';
import { POWERSHELL } from '../bin-paths.ts';
import type { LaunchSpec } from './capture.ts';

/** Absolute path of the shipped script, resolved from this module and never from input. */
const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/audio.ps1', import.meta.url));

const SPEC: LaunchSpec = {
  file: POWERSHELL,
  args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT_PATH],
};

/** Windows needs no preparation: the script compiles its own small helper when it starts. */
export function launchWindows(): Promise<LaunchSpec> {
  return Promise.resolve(SPEC);
}
