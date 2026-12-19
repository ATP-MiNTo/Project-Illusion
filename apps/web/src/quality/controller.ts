import { LEVELS, QualityGovernor } from '@pi/quality';
import type { Level, PressureState } from '@pi/quality';
import type { Power } from '@pi/quality';
import type { AppStore } from '../store/state.ts';
import type { FrameLoop } from '../viewport/loop.ts';
import type { Stage } from '../viewport/stage.ts';
import type { Viewport } from '../viewport/viewport.ts';

interface PressureRecord {
  state: PressureState;
}

interface PressureObserverLike {
  observe(source: 'cpu'): Promise<void>;
  disconnect(): void;
}

type PressureObserverCtor = new (
  callback: (records: PressureRecord[]) => void,
) => PressureObserverLike;

/**
 * Connects the pure governor to the app: readings, frame samples and the Compute Pressure state
 * in, level changes out. A level change adjusts frame cap, render scale and background detail.
 */
export class QualityController {
  readonly governor = new QualityGovernor();
  private loop: FrameLoop | null = null;
  private applied = false;

  constructor(
    private readonly store: AppStore,
    private readonly viewport: Viewport,
    private readonly stage: Stage,
  ) {}

  start(loop: FrameLoop): void {
    this.loop = loop;
    this.governor.setMode(this.store.get().quality);
    this.apply();
    this.store.subscribe(
      (s) => s.quality,
      (mode) => {
        this.governor.setMode(mode);
        this.apply();
      },
    );
    this.watchPressure();
  }

  /** Background mode: Auto stops at this level (null: no cap). Runtime only, never saved. */
  capAt(level: Level | null): void {
    if (this.governor.setCap(level)) this.apply();
  }

  /** A reading from the system helper, or nulls when the helper cannot be reached. */
  reading(cpu: number | null, memory: number | null, power: Power, nowMs: number): void {
    this.governor.setReading(cpu, memory, power);
    this.store.set({ cpu, memory, power });
    this.apply(nowMs);
  }

  /** The window changed size or the tab came back: frame samples pause for a moment. */
  disturb(nowMs: number): void {
    this.governor.disturb(nowMs);
  }

  frameSample(dtMs: number, nowMs: number): void {
    if (this.governor.frameSample(dtMs, nowMs)) this.apply(nowMs);
  }

  private apply(nowMs: number = performance.now()): void {
    const g = this.governor;
    const s = this.store.get();
    const levelChanged = s.level !== g.level;
    this.store.set({ level: g.level, maxAllowed: g.maxAllowed, maxDegraded: g.maxDegraded });
    if (!levelChanged && this.applied) return;
    this.applied = true;
    const params = LEVELS[g.level];
    this.viewport.setLevel(params);
    this.stage.syncBackgroundSize();
    this.stage.setQuality(params);
    this.loop?.setFrameCap(params.frameCap);
    this.loop?.markDirty();
    g.disturb(nowMs);
  }

  private watchPressure(): void {
    const Ctor = (window as unknown as { PressureObserver?: PressureObserverCtor })
      .PressureObserver;
    if (!Ctor) return;
    try {
      const observer = new Ctor((records) => {
        const last = records[records.length - 1];
        if (last && this.governor.setPressure(last.state)) this.apply();
      });
      observer.observe('cpu').catch(() => {
        // Not allowed here: carry on without it.
      });
    } catch {
      // Not supported: carry on without it.
    }
  }
}
