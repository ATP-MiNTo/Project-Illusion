import { open, readdir } from 'node:fs/promises';
import os from 'node:os';
import { run } from './exec.ts';
import {
  cpuPercent,
  memoryPercentFromOs,
  parseBatteryStatus,
  parsePmset,
  parsePowerSupplies,
  parseVmStat,
  sumCpuTimes,
} from './parsers.ts';
import type { Power, PowerSupply } from './parsers.ts';

export interface SystemReading {
  cpu: number | null;
  memory: number | null;
  power: Power;
}

const CPU_WINDOW_MS = 1000;
const POWER_CACHE_MS = 15_000;

const WINDOWS_BATTERY_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  '(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }) -join ","',
] as const;

const POWER_SUPPLY_DIR = '/sys/class/power_supply';
const MAX_SUPPLIES = 16;
const MAX_SUPPLY_FILE_BYTES = 64;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readCpu(): Promise<number | null> {
  const a = sumCpuTimes(os.cpus());
  await sleep(CPU_WINDOW_MS);
  return cpuPercent(a, sumCpuTimes(os.cpus()));
}

async function readMemory(platform: NodeJS.Platform): Promise<number | null> {
  if (platform === 'darwin') {
    const out = await run('vm_stat', []);
    const fromVmStat = out === null ? null : parseVmStat(out, os.totalmem());
    if (fromVmStat !== null) return fromVmStat;
  }
  return memoryPercentFromOs(os.freemem(), os.totalmem());
}

/** Reads at most a few bytes of one sysfs file, or null when it is missing or unreadable. */
async function readSmallFile(path: string): Promise<string | null> {
  let handle;
  try {
    handle = await open(path, 'r');
    const buffer = Buffer.alloc(MAX_SUPPLY_FILE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, MAX_SUPPLY_FILE_BYTES, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Linux: the type and online state of each power supply in sysfs. A fixed path, no shell. */
async function readLinuxPower(): Promise<Power> {
  let names: string[];
  try {
    names = (await readdir(POWER_SUPPLY_DIR)).slice(0, MAX_SUPPLIES);
  } catch {
    return 'unknown';
  }
  const supplies = await Promise.all(
    names.map(async (name): Promise<PowerSupply | null> => {
      // Entry names come from the kernel: skip anything that could climb out of the folder.
      if (name.includes('/') || name.startsWith('.')) return null;
      const dir = `${POWER_SUPPLY_DIR}/${name}`;
      const type = await readSmallFile(`${dir}/type`);
      if (type === null) return null;
      const online = await readSmallFile(`${dir}/online`);
      return { type, online };
    }),
  );
  const read = supplies.filter((s): s is PowerSupply => s !== null);
  // Entries that exist but none of which can be read say nothing: unknown, not mains.
  if (names.length > 0 && read.length === 0) return 'unknown';
  return parsePowerSupplies(read);
}

async function readPower(platform: NodeJS.Platform): Promise<Power> {
  if (platform === 'darwin') {
    const out = await run('pmset', ['-g', 'batt']);
    return out === null ? 'unknown' : parsePmset(out);
  }
  if (platform === 'win32') {
    const out = await run('powershell.exe', WINDOWS_BATTERY_ARGS);
    return out === null ? 'unknown' : parseBatteryStatus(out);
  }
  if (platform === 'linux') return readLinuxPower();
  return 'unknown';
}

/** Takes one reading at a time: concurrent callers share the reading in flight. */
export class SystemReader {
  private inFlight: Promise<SystemReading> | null = null;
  private power: Power = 'unknown';
  private powerAt = -Infinity;

  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly now: () => number = Date.now,
  ) {}

  read(): Promise<SystemReading> {
    this.inFlight ??= this.take().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async readCachedPower(): Promise<Power> {
    const t = this.now();
    if (t - this.powerAt >= POWER_CACHE_MS) {
      this.power = await readPower(this.platform);
      this.powerAt = t;
    }
    return this.power;
  }

  private async take(): Promise<SystemReading> {
    const [cpu, memory, power] = await Promise.all([
      readCpu().catch(() => null),
      readMemory(this.platform).catch(() => null),
      this.readCachedPower().catch((): Power => 'unknown'),
    ]);
    return { cpu, memory, power };
  }
}
