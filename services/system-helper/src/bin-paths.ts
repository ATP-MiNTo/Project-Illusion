import path from 'node:path';

/** Accepts only an absolute Windows path with no quote or shell-special character. */
const WINDOWS_ROOT = /^[A-Za-z]:\\[^"<>|?*]*$/;

function windowsRoot(env: string | undefined): string {
  return env !== undefined && WINDOWS_ROOT.test(env) ? env : 'C:\\Windows';
}

/** Windows PowerShell 5.1 by absolute path, never through PATH. */
export const POWERSHELL = path.win32.join(
  windowsRoot(process.env.SystemRoot),
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

export const OSASCRIPT = '/usr/bin/osascript';
export const PGREP = '/usr/bin/pgrep';
export const SWIFTC = '/usr/bin/swiftc';
export const XCODE_SELECT = '/usr/bin/xcode-select';
