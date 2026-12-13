export type Power = 'mains' | 'battery' | 'unknown';

export interface CpuTimes {
  readonly idle: number;
  readonly total: number;
}

export interface CpuInfoLike {
  readonly times: {
    readonly user: number;
    readonly nice: number;
    readonly sys: number;
    readonly idle: number;
    readonly irq: number;
  };
}

export function sumCpuTimes(cpus: readonly CpuInfoLike[]): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function clampPercent(v: number): number {
  return Math.min(100, Math.max(0, Math.round(v)));
}

/** CPU use between two snapshots, in percent, or null when no time passed. */
export function cpuPercent(a: CpuTimes, b: CpuTimes): number | null {
  const total = b.total - a.total;
  if (total <= 0) return null;
  return clampPercent((1 - (b.idle - a.idle) / total) * 100);
}

/** Memory use in percent from os.freemem and os.totalmem. */
export function memoryPercentFromOs(free: number, total: number): number | null {
  if (!(total > 0)) return null;
  return clampPercent(((total - free) / total) * 100);
}

/**
 * macOS memory use from `vm_stat`: pages active, wired and held by the compressor, over all
 * pages. `totalBytes` comes from os.totalmem.
 */
export function parseVmStat(output: string, totalBytes: number): number | null {
  const size = /page size of (\d+) bytes/.exec(output);
  const pageSize = size?.[1] ? Number(size[1]) : 4096;
  const pages = (label: string): number | null => {
    const m = new RegExp(`^${label}:\\s+(\\d+)\\.`, 'm').exec(output);
    return m?.[1] ? Number(m[1]) : null;
  };
  const active = pages('Pages active');
  const wired = pages('Pages wired down');
  const compressed = pages('Pages occupied by compressor');
  if (active === null || wired === null || !(totalBytes > 0)) return null;
  const used = (active + wired + (compressed ?? 0)) * pageSize;
  return clampPercent((used / totalBytes) * 100);
}

/** macOS power from `pmset -g batt`. A machine without a battery counts as mains. */
export function parsePmset(output: string): Power {
  const source = /Now drawing from '([^']+)'/.exec(output);
  if (!source?.[1]) return 'unknown';
  if (/AC Power/i.test(source[1])) return 'mains';
  if (/Battery Power/i.test(source[1])) return 'battery';
  if (/UPS Power/i.test(source[1])) return 'mains';
  return 'unknown';
}

/**
 * Windows power from the BatteryStatus values of Win32_Battery, joined by commas. No output means
 * no battery, which counts as mains. 1 discharging, 4 low and 5 critical are battery.
 */
export function parseBatteryStatus(output: string): Power {
  const values = output
    .split(/[\s,]+/)
    .filter((s) => s.length > 0)
    .map(Number);
  if (values.length === 0) return 'mains';
  if (values.some((v) => Number.isNaN(v))) return 'unknown';
  if (values.some((v) => v === 1 || v === 4 || v === 5)) return 'battery';
  if (values.every((v) => v === 10)) return 'unknown';
  return 'mains';
}

/** One entry of `/sys/class/power_supply`: its type, and `online` when it has one. */
export interface PowerSupply {
  type: string;
  online: string | null;
}

/**
 * Linux power from the power supplies. A Mains or USB supply that is online is mains. Otherwise a
 * battery means battery. A machine with no battery at all (including an empty list) counts as
 * mains, as on the other systems. A directory that cannot be read is the caller's unknown.
 */
export function parsePowerSupplies(supplies: readonly PowerSupply[]): Power {
  let battery = false;
  for (const s of supplies) {
    const type = s.type.trim().toLowerCase();
    if ((type === 'mains' || type.startsWith('usb')) && s.online?.trim() === '1') return 'mains';
    if (type === 'battery') battery = true;
  }
  return battery ? 'battery' : 'mains';
}
