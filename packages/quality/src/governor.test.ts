import { describe, expect, it } from 'vitest';
import { QualityGovernor } from './governor.ts';
import {
  CALM_MS,
  FAILED_LIFT_MS,
  IGNORE_AFTER_CHANGE_MS,
  IGNORE_AFTER_DISTURB_MS,
  MAX_CALM_MS,
  OVERLOAD_MS,
  RAISE_READINGS,
} from './levels.ts';

/** A governor on mains power with light load: Auto runs Max. */
function onMains(cpu = 10): QualityGovernor {
  const g = new QualityGovernor();
  // The ladder starts at High, so going up to Max takes RAISE_READINGS clear readings.
  for (let i = 0; i < RAISE_READINGS; i += 1) g.setReading(cpu, 30, 'mains');
  return g;
}

/** Feeds slow frames of `dt` ms from `start` until the level changes; returns the time after. */
function overload(g: QualityGovernor, start: number, dt = 100): number {
  let now = start;
  for (let i = 0; i < 1000; i += 1) {
    now += dt;
    if (g.frameSample(dt, now)) return now;
  }
  throw new Error('level never changed');
}

describe('QualityGovernor defaults', () => {
  it('starts on High with Max not allowed', () => {
    const g = new QualityGovernor();
    expect(g.level).toBe('high');
    expect(g.maxAllowed).toBe(false);
    expect(g.maxDegraded).toBe(false);
    expect(g.powerState).toBe('unknown');
  });
});

describe('readings in Auto', () => {
  it('runs Max on mains power with a light load', () => {
    const g = new QualityGovernor();
    expect(g.setReading(10, 30, 'mains')).toBe(false);
    expect(g.level).toBe('high');
    expect(g.maxAllowed).toBe(true);
    expect(g.setReading(10, 30, 'mains')).toBe(true);
    expect(g.level).toBe('max');
  });

  it('holds High on battery or unknown power even with a light load', () => {
    const g = new QualityGovernor();
    g.setReading(5, 10, 'battery');
    expect(g.level).toBe('high');
    g.setReading(5, 10, 'unknown');
    expect(g.level).toBe('high');
  });

  it('holds High while the CPU is unknown', () => {
    const g = new QualityGovernor();
    g.setReading(null, null, 'mains');
    expect(g.level).toBe('high');
  });

  it('steps down at once at each CPU limit', () => {
    const g = onMains();
    expect(g.setReading(40, 30, 'mains')).toBe(true);
    expect(g.level).toBe('high');
    g.setReading(65, 30, 'mains');
    expect(g.level).toBe('medium');
    g.setReading(85, 30, 'mains');
    expect(g.level).toBe('low');
    expect(g.setReading(99, 30, 'mains')).toBe(false);
  });

  it('drops one level for memory above the limit, not at it', () => {
    const at = onMains();
    at.setReading(10, 90, 'mains');
    expect(at.level).toBe('max');
    const over = onMains();
    over.setReading(10, 91, 'mains');
    expect(over.level).toBe('high');
  });

  it('does not drop below Low for memory on top of a high CPU', () => {
    const g = onMains();
    g.setReading(95, 99, 'mains');
    expect(g.level).toBe('low');
  });

  it('steps up only after RAISE_READINGS readings clear of the limit by the margin', () => {
    const g = onMains();
    g.setReading(70, 30, 'mains');
    expect(g.level).toBe('medium');
    // 61 is under the limit of 65 but inside the 5 point margin: no step up.
    for (let i = 0; i < 5; i += 1) expect(g.setReading(61, 30, 'mains')).toBe(false);
    expect(g.level).toBe('medium');
    // 55 is clear: the first reading counts, the second raises.
    for (let i = 0; i < RAISE_READINGS - 1; i += 1) {
      expect(g.setReading(55, 30, 'mains')).toBe(false);
    }
    expect(g.setReading(55, 30, 'mains')).toBe(true);
    expect(g.level).toBe('high');
  });

  it('resets the raise count when a reading is not clear', () => {
    const g = onMains();
    g.setReading(70, 30, 'mains');
    g.setReading(55, 30, 'mains');
    g.setReading(61, 30, 'mains');
    g.setReading(55, 30, 'mains');
    expect(g.level).toBe('medium');
    g.setReading(55, 30, 'mains');
    expect(g.level).toBe('high');
  });

  it('resets the raise count when the reading returns to the same step', () => {
    const g = onMains();
    g.setReading(70, 30, 'mains');
    g.setReading(55, 30, 'mains');
    g.setReading(70, 30, 'mains');
    g.setReading(55, 30, 'mains');
    expect(g.level).toBe('medium');
  });

  it('goes back to High when mains power is lost', () => {
    const g = onMains();
    expect(g.level).toBe('max');
    expect(g.setReading(10, 30, 'battery')).toBe(true);
    expect(g.level).toBe('high');
  });
});

describe('manual modes', () => {
  it('uses the chosen level whatever the readings say', () => {
    const g = onMains(95);
    g.setMode('medium');
    expect(g.level).toBe('medium');
    g.setReading(1, 1, 'battery');
    expect(g.level).toBe('medium');
    expect(g.maxDegraded).toBe(false);
  });

  it('reports a change only when something changed', () => {
    const g = new QualityGovernor();
    expect(g.setMode('auto')).toBe(false);
    expect(g.setMode('low')).toBe(true);
    expect(g.setMode('low')).toBe(false);
  });

  it('runs High and flags degraded for Max and Ultra without mains power', () => {
    for (const mode of ['max', 'ultra'] as const) {
      const g = new QualityGovernor();
      g.setReading(10, 10, 'battery');
      expect(g.setMode(mode)).toBe(true);
      expect(g.level).toBe('high');
      expect(g.maxDegraded).toBe(true);
      expect(g.setReading(10, 10, 'mains')).toBe(true);
      expect(g.level).toBe(mode);
      expect(g.maxDegraded).toBe(false);
    }
  });

  it('ignores frame samples', () => {
    const g = onMains();
    g.setMode('low');
    expect(g.frameSample(1000, 5000)).toBe(false);
    expect(g.level).toBe('low');
  });
});

describe('setCap', () => {
  it('keeps Auto from going above High', () => {
    const g = onMains();
    expect(g.level).toBe('max');
    expect(g.setCap('high')).toBe(true);
    expect(g.level).toBe('high');
    expect(g.setReading(5, 5, 'mains')).toBe(false);
    expect(g.level).toBe('high');
  });

  it('keeps Auto from going above Medium', () => {
    const g = onMains();
    expect(g.setCap('medium')).toBe(true);
    expect(g.level).toBe('medium');
    expect(g.setReading(5, 5, 'mains')).toBe(false);
    expect(g.level).toBe('medium');
  });

  it('moves between caps and restores Max when switched off again', () => {
    const g = onMains();
    g.setCap('medium');
    expect(g.setCap('high')).toBe(true);
    expect(g.level).toBe('high');
    expect(g.setCap(null)).toBe(true);
    expect(g.level).toBe('max');
  });

  it('still lets Auto go down', () => {
    const g = onMains();
    g.setCap('high');
    g.setReading(70, 30, 'mains');
    expect(g.level).toBe('medium');
    g.setCap('medium');
    expect(g.level).toBe('medium');
    g.setReading(95, 30, 'mains');
    expect(g.level).toBe('low');
  });

  it('reports no change when already at the cap', () => {
    const g = new QualityGovernor();
    expect(g.setCap('high')).toBe(false);
    expect(g.setCap(null)).toBe(false);
  });

  it('treats Ultra as no cap', () => {
    const g = onMains();
    expect(g.setCap('ultra')).toBe(false);
    expect(g.level).toBe('max');
  });

  it('leaves a manual Max or Ultra alone', () => {
    const g = onMains();
    g.setCap('medium');
    g.setMode('ultra');
    expect(g.level).toBe('ultra');
    g.setMode('max');
    expect(g.level).toBe('max');
  });
});

describe('compute pressure', () => {
  it('lifts the floor to Medium when serious and to Low when critical', () => {
    const g = onMains();
    expect(g.setPressure('fair')).toBe(false);
    expect(g.level).toBe('max');
    expect(g.setPressure('serious')).toBe(true);
    expect(g.level).toBe('medium');
    expect(g.setPressure('critical')).toBe(true);
    expect(g.level).toBe('low');
    expect(g.setPressure('nominal')).toBe(true);
    expect(g.level).toBe('max');
  });

  it('does not lift a level that is already lower than the floor', () => {
    const g = onMains();
    g.setReading(95, 30, 'mains');
    g.setPressure('serious');
    expect(g.level).toBe('low');
  });

  it('does not touch a manual level', () => {
    const g = onMains();
    g.setMode('high');
    g.setPressure('critical');
    expect(g.level).toBe('high');
  });
});

describe('frame samples', () => {
  it('drops a level after OVERLOAD_MS of slow frames', () => {
    const g = onMains();
    let now = 10_000;
    // 50 ms frames are over the budget of Max (about 18 ms at the 55 fps default).
    let changed = false;
    for (let t = 0; t < OVERLOAD_MS - 50; t += 50) {
      now += 50;
      changed = changed || g.frameSample(50, now);
    }
    expect(changed).toBe(false);
    expect(g.level).toBe('max');
    now += 100;
    expect(g.frameSample(100, now)).toBe(true);
    expect(g.level).toBe('high');
  });

  it('ignores good frames and resets the slow run', () => {
    const g = onMains();
    let now = 10_000;
    for (let i = 0; i < 20; i += 1) {
      now += 100;
      g.frameSample(100, now);
      now += 10;
      g.frameSample(10, now);
    }
    expect(g.level).toBe('max');
  });

  it('judges the budget by the frame cap of the level in use', () => {
    const g = new QualityGovernor();
    // High is capped at 60 fps: a 20 ms frame is under 1.5 x 16.7 ms and counts as good.
    let now = 10_000;
    for (let i = 0; i < 500; i += 1) {
      now += 20;
      g.frameSample(20, now);
    }
    expect(g.level).toBe('high');
    // 30 ms is over it.
    overload(g, now, 30);
    expect(g.level).toBe('medium');
  });

  it('ignores samples after a disturb and starts counting afterwards', () => {
    const g = onMains();
    g.disturb(10_000);
    let now = 10_000;
    for (let t = 0; t < IGNORE_AFTER_DISTURB_MS; t += 100) {
      now += 100;
      if (now < 10_000 + IGNORE_AFTER_DISTURB_MS) expect(g.frameSample(100, now)).toBe(false);
    }
    expect(g.level).toBe('max');
    overload(g, now);
    expect(g.level).toBe('high');
  });

  it('ignores samples for a while after a change', () => {
    const g = onMains();
    const at = overload(g, 10_000);
    expect(g.level).toBe('high');
    let now = at;
    for (let t = 0; t < IGNORE_AFTER_CHANGE_MS - 100; t += 100) {
      now += 100;
      expect(g.frameSample(500, now)).toBe(false);
    }
    expect(g.level).toBe('high');
  });

  it('walks down to Low and stays there', () => {
    const g = onMains();
    let now = 10_000;
    const seen: string[] = [g.level];
    for (let i = 0; i < 6; i += 1) {
      try {
        now = overload(g, now + IGNORE_AFTER_CHANGE_MS, 100);
        seen.push(g.level);
      } catch {
        break;
      }
    }
    expect(seen).toEqual(['max', 'high', 'medium', 'low']);
  });

  it('recovers one level after CALM_MS of good frames', () => {
    const g = onMains();
    let now = overload(g, 10_000);
    expect(g.level).toBe('high');
    let changed = false;
    const end = now + CALM_MS + IGNORE_AFTER_CHANGE_MS + 1000;
    while (now < end && !changed) {
      now += 16;
      changed = g.frameSample(16, now);
    }
    expect(changed).toBe(true);
    expect(g.level).toBe('max');
  });

  it('does not recover while frames stay slow in between', () => {
    const g = onMains();
    let now = overload(g, 10_000);
    for (let i = 0; i < 200; i += 1) {
      now += 16;
      g.frameSample(16, now);
      now += 100;
      g.frameSample(100, now);
    }
    expect(g.level).not.toBe('max');
  });

  it('waits longer after a lift that failed, up to the cap', () => {
    const g = onMains();
    let now = overload(g, 10_000);
    // Recover, then overload again within FAILED_LIFT_MS of the lift.
    for (let round = 0; round < 8; round += 1) {
      let changed = false;
      while (!changed) {
        now += 100;
        changed = g.frameSample(16, now);
      }
      expect(g.level).toBe('max');
      now += IGNORE_AFTER_CHANGE_MS;
      let dropped = false;
      let slow = 0;
      while (!dropped && slow < FAILED_LIFT_MS) {
        now += 100;
        slow += 100;
        dropped = g.frameSample(100, now);
      }
      expect(dropped).toBe(true);
    }
    // After many failed lifts the wait is capped: a calm period of MAX_CALM_MS always recovers.
    let calm = 0;
    let recovered = false;
    while (calm <= MAX_CALM_MS + IGNORE_AFTER_CHANGE_MS && !recovered) {
      now += 100;
      calm += 100;
      recovered = g.frameSample(16, now);
    }
    expect(recovered).toBe(true);
  });

  it('keeps a frame level offset inside the ladder when readings improve and fall', () => {
    const g = onMains();
    overload(g, 10_000);
    expect(g.level).toBe('high');
    g.setReading(95, 30, 'mains');
    expect(g.level).toBe('low');
    g.setReading(10, 30, 'mains');
    g.setReading(10, 30, 'mains');
    expect(['max', 'high', 'medium', 'low']).toContain(g.level);
  });

  it('takes a frame offset on top of the reading level', () => {
    const g = onMains();
    g.setReading(70, 30, 'mains');
    expect(g.level).toBe('medium');
    overload(g, 10_000);
    expect(g.level).toBe('low');
  });
});

describe('the rich frame cap in Auto', () => {
  const level = (g: QualityGovernor): string => g.level;

  /** Feeds `count` frames of `dt` ms and reports whether the level ever changed. */
  function feed(g: QualityGovernor, start: number, dt: number, count: number): boolean {
    let now = start;
    let changed = false;
    for (let i = 0; i < count; i += 1) {
      now += dt;
      changed = g.frameSample(dt, now) || changed;
    }
    return changed;
  }

  it('holds High while Enchant keeps its 30 frame cap', () => {
    const g = new QualityGovernor();
    g.setRichActive(true);
    expect(feed(g, IGNORE_AFTER_DISTURB_MS, 34, 600)).toBe(false);
    expect(g.level).toBe('high');
  });

  it('counts 34 ms frames as slow at High without one', () => {
    const g = new QualityGovernor();
    expect(feed(g, IGNORE_AFTER_DISTURB_MS, 34, 600)).toBe(true);
    expect(g.level).toBe('medium');
  });

  it('steps to Medium, the plain version, when 30 is missed for long', () => {
    const g = new QualityGovernor();
    g.setRichActive(true);
    overload(g, IGNORE_AFTER_DISTURB_MS, 60);
    expect(g.level).toBe('medium');
  });

  it('waits twice as long after a lift back to the enchanted version fails', () => {
    const g = new QualityGovernor();
    g.setRichActive(true);
    let now = overload(g, IGNORE_AFTER_DISTURB_MS, 60) + IGNORE_AFTER_CHANGE_MS;
    while (level(g) === 'medium') {
      now += 33;
      g.frameSample(33, now);
    }
    expect(level(g)).toBe('high');
    now = overload(g, now + IGNORE_AFTER_CHANGE_MS, 60) + IGNORE_AFTER_CHANGE_MS;
    let calm = 0;
    while (level(g) === 'medium') {
      now += 33;
      calm += 33;
      g.frameSample(33, now);
    }
    expect(calm).toBeGreaterThanOrEqual(2 * CALM_MS);
  });

  it('starts the overload time again when the rich state changes', () => {
    const g = new QualityGovernor();
    feed(g, IGNORE_AFTER_DISTURB_MS, 100, OVERLOAD_MS / 100 - 1);
    g.setRichActive(true);
    g.setRichActive(true);
    expect(feed(g, IGNORE_AFTER_DISTURB_MS + OVERLOAD_MS, 60, 10)).toBe(false);
  });

  it('holds Max at the 30 cap by default and counts the same frames as slow at 60', () => {
    const steady = new QualityGovernor();
    steady.setReading(10, 20, 'mains');
    steady.setReading(10, 20, 'mains');
    steady.setMode('auto');
    steady.setRichActive(true);
    const top = steady.level;
    expect(top).toBe('max');
    expect(feed(steady, IGNORE_AFTER_DISTURB_MS, 34, 600)).toBe(false);
    steady.setRichFps(60);
    expect(feed(steady, IGNORE_AFTER_DISTURB_MS + 30_000, 34, 600)).toBe(true);
    expect(steady.level).not.toBe(top);
  });
});
