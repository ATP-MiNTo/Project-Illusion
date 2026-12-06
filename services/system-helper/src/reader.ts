import os from 'node:os';
import { run } from './exec.ts';
import {
  cpuPercent,
  memoryPercentFromOs,
  parseBatteryStatus,
  parsePmset,
  parseVmStat,
  sumCpuTimes,
} from './parsers.ts';
import type { Power } from './parsers.ts';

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

async function readPower(platform: NodeJS.Platform): Promise<Power> {
  if (platform === 'darwin') {
    const out = await run('pmset', ['-g', 'batt']);
    return out === null ? 'unknown' : parsePmset(out);
  }
  if (platform === 'win32') {
    const out = await run('powershell.exe', WINDOWS_BATTERY_ARGS);
    return out === null ? 'unknown' : parseBatteryStatus(out);
  }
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
