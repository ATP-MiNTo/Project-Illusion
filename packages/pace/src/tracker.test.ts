import { describe, expect, it } from 'vitest';
import { MAX_PACE, MIN_PACE, PaceTracker, paceFor } from './tracker.ts';

const FRAME_MS = 16;
const PEAK_DECAY = 0.99885;

interface Part {
  seconds: number;
  /** Felt tempo, 0 for a pad with no beat. */
  bpm: number;
  /** Quiet hits between the beats, per beat. */
  hats?: number;
  /** Extra hits half-way between the beats, against 0.8 and 0.6 for the beats themselves. */
  fill?: number;
  /** What the volume does to the sound. */
  gain?: number;
}

interface Options {
  jitterMs?: number;
  drop?: number;
}

/** Deterministic noise, 0 to 1. */
function noise(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a * 48271) % 2147483647;
    return a / 2147483647;
  };
}

/**
 * Frames as the helper would send them: decaying hits in the bands, each divided by a slowly
 * falling peak, so a change of volume shows as it does in the real analyser. One player keeps
 * its clock and peaks, so a second call carries straight on.
 */
function player(tracker: PaceTracker, options: Options = {}) {
  const random = noise(7);
  const peaks = [0.003, 0.003, 0.003];
  let at = 1000;
  return (...parts: readonly Part[]): number[] => {
    const paces: number[] = [];
    for (const part of parts) {
      const gain = part.gain ?? 1;
      const beat = part.bpm > 0 ? 60 / part.bpm : 0;
      const hats = part.hats ?? 1;
      for (let i = 0; i * FRAME_MS < part.seconds * 1000; i += 1) {
        const t = (i * FRAME_MS) / 1000;
        let low = 0.1;
        let mid = 0.3;
        let high = 0.05;
        if (beat > 0) {
          const since = t % beat;
          const count = Math.floor(t / beat);
          const hit = Math.exp(-since * 14);
          low += count % 2 === 0 ? 0.8 * hit : 0.1 * hit;
          mid += count % 2 === 1 ? 0.6 * hit : 0.15 * hit;
          high += 0.3 * Math.exp(-(t % (beat / (hats + 1))) * 40);
          const extra = (part.fill ?? 0) * Math.exp(-((t + beat / 2) % beat) * 14);
          low += extra;
          mid += 0.6 * extra;
        } else {
          low = 0.5 + 0.05 * Math.sin(t);
          mid = 0.6 + 0.05 * Math.sin(t * 1.7);
          high = 0.3;
        }
        at += FRAME_MS;
        const frame = [low, mid, high].map((v, k) => {
          const heard = (v + random() * 0.01) * gain * 0.5;
          const peak = Math.max((peaks[k] ?? 0) * PEAK_DECAY, heard, 0.003);
          peaks[k] = peak;
          return Math.round((heard / peak) * 1000) / 1000;
        });
        if (random() >= (options.drop ?? 0)) {
          const now = at + (random() - 0.5) * (options.jitterMs ?? 0);
          const l = gain > 0 ? 0.6 + Math.log10(gain) / 3 : 0;
          tracker.push(l, frame[0] ?? 0, frame[1] ?? 0, frame[2] ?? 0, now);
        }
        paces.push(tracker.step(at, FRAME_MS / 1000));
      }
    }
    return paces;
  };
}

/** The paces of the last `seconds`. */
const tail = (paces: readonly number[], seconds: number): number[] =>
  paces.slice(-Math.round((seconds * 1000) / FRAME_MS));

describe('paceFor', () => {
  it('is 1 near 105 to 110, slow for a ballad and fast above 160', () => {
    expect(paceFor(108, 3.2)).toBeCloseTo(1, 2);
    expect(paceFor(65, 1.8)).toBeGreaterThanOrEqual(MIN_PACE);
    expect(paceFor(65, 1.8)).toBeLessThan(0.7);
    expect(paceFor(170, 5)).toBeGreaterThan(1.4);
    expect(paceFor(500, 20)).toBe(MAX_PACE);
    expect(paceFor(10, 0)).toBe(MIN_PACE);
    expect(paceFor(0, 3)).toBe(1);
  });
});

describe('PaceTracker', () => {
  it.each([65, 80, 100, 120, 140, 175])('finds a steady %i BPM', (bpm) => {
    const tracker = new PaceTracker();
    const paces = player(tracker)({ seconds: 25, bpm });
    expect(Math.abs(tracker.state.bpm - bpm) / bpm).toBeLessThan(0.05);
    expect(tracker.state.listening).toBe(true);
    const want = paceFor(bpm, tracker.state.busy);
    for (const pace of tail(paces, 8)) expect(Math.abs(Math.log(pace / want))).toBeLessThan(0.1);
  });

  it('reads a 70 BPM ballad with eighth-note hats as 70, not 140', () => {
    const tracker = new PaceTracker();
    player(tracker)({ seconds: 25, bpm: 70, hats: 1 });
    expect(tracker.state.bpm).toBeGreaterThan(66);
    expect(tracker.state.bpm).toBeLessThan(74);
    expect(tracker.state.pace).toBeLessThan(0.75);
  });

  it('stays fast for busy 170 BPM', () => {
    const tracker = new PaceTracker();
    player(tracker)({ seconds: 25, bpm: 170, hats: 1 });
    expect(tracker.state.bpm).toBeGreaterThan(160);
    expect(tracker.state.pace).toBeGreaterThan(1.35);
  });

  it.each([
    [1, 0.1],
    [0.1, 1],
  ])('is not moved by a volume step from %d to %d', (from, to) => {
    const tracker = new PaceTracker();
    const play = player(tracker);
    const before = play({ seconds: 20, bpm: 126, gain: from }).at(-1) ?? 0;
    const after = play({ seconds: 20, bpm: 126, gain: to });
    for (const pace of after) expect(Math.abs(pace - before)).toBeLessThan(0.08);
  });

  it('goes back to 1 in silence and when the frames stop', () => {
    const quiet = new PaceTracker();
    player(quiet)({ seconds: 20, bpm: 70 }, { seconds: 15, bpm: 0, gain: 0 });
    expect(quiet.state.listening).toBe(false);
    expect(quiet.state.pace).toBeCloseTo(1, 2);
    expect(quiet.state.bpm).toBe(0);

    const stopped = new PaceTracker();
    player(stopped)({ seconds: 20, bpm: 160 });
    for (let i = 1; i <= 1000; i += 1) stopped.step(21_000 + i * 16, 0.016);
    expect(stopped.state.target).toBe(1);
    expect(stopped.state.pace).toBeCloseTo(1, 2);
  });

  it('stays near 1 for a pad with no beat', () => {
    const tracker = new PaceTracker();
    for (const pace of player(tracker)({ seconds: 30, bpm: 0 })) {
      expect(pace).toBeGreaterThan(0.9);
      expect(pace).toBeLessThan(1.1);
    }
  });

  it('picks up a new song within 12 seconds', () => {
    const tracker = new PaceTracker();
    const play = player(tracker);
    play({ seconds: 25, bpm: 68 });
    expect(tracker.state.pace).toBeLessThan(0.75);
    play({ seconds: 12, bpm: 150 });
    expect(tracker.state.pace).toBeGreaterThan(1.15);
    play({ seconds: 8, bpm: 150 });
    expect(tracker.state.pace).toBeGreaterThan(1.25);
  });

  it.each([0.3, 0.6])('does not double for a busy passage in a slow song, fill %d', (fill) => {
    const tracker = new PaceTracker();
    const play = player(tracker);
    play({ seconds: 30, bpm: 62 });
    const during = play({ seconds: 15, bpm: 62, fill, hats: 3 });
    const after = play({ seconds: 15, bpm: 62 });
    for (const pace of [...during, ...after]) expect(pace).toBeLessThan(0.7);
    expect(Math.abs(tracker.state.bpm - 62)).toBeLessThan(3);
  });

  it.each([
    [62, 170],
    [170, 68],
    [150, 62],
  ])('follows a change from %i to %i BPM with no gap within 15 seconds', (from, to) => {
    const tracker = new PaceTracker();
    const play = player(tracker);
    play({ seconds: 30, bpm: from });
    play({ seconds: 15, bpm: to });
    const after = play({ seconds: 10, bpm: to });
    const want = paceFor(to, tracker.state.busy);
    expect(Math.abs(tracker.state.bpm - to) / to).toBeLessThan(0.05);
    for (const pace of after) expect(Math.abs(Math.log(pace / want))).toBeLessThan(0.15);
  });

  it('keeps the pace through a few unclear seconds', () => {
    const tracker = new PaceTracker();
    const play = player(tracker);
    play({ seconds: 25, bpm: 66 });
    for (const pace of play({ seconds: 5, bpm: 0 })) expect(pace).toBeLessThan(0.75);
  });

  it('copes with jitter and dropped frames', () => {
    const tracker = new PaceTracker();
    player(tracker, { jitterMs: 30, drop: 0.08 })({ seconds: 30, bpm: 120 });
    expect(Math.abs(tracker.state.bpm - 120)).toBeLessThan(5);
    expect(tracker.state.confidence).toBeGreaterThan(0.5);
  });

  it('stays in bounds and free of NaN whatever it is given', () => {
    const tracker = new PaceTracker();
    const bad = [NaN, Infinity, -1, 5, 0, 0.5];
    const random = noise(3);
    const pick = (): number => bad[Math.floor(random() * bad.length)] ?? 0;
    for (let i = 0; i < 4000; i += 1) {
      const now = i % 97 === 0 ? pick() : i * 16 - (i % 131 === 0 ? 500 : 0);
      tracker.push(pick(), pick(), pick(), pick(), now);
      tracker.step(i % 89 === 0 ? NaN : i * 16, i % 83 === 0 ? NaN : 0.016);
      const s = tracker.state;
      expect(s.pace).toBeGreaterThanOrEqual(MIN_PACE);
      expect(s.pace).toBeLessThanOrEqual(MAX_PACE);
      for (const v of [s.bpm, s.confidence, s.busy, s.target])
        expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('forgets everything on reset, and starts again after a long gap', () => {
    const tracker = new PaceTracker();
    player(tracker)({ seconds: 20, bpm: 70 });
    tracker.reset();
    expect(tracker.state).toMatchObject({ bpm: 0, pace: 1, target: 1, listening: false });
    player(tracker)({ seconds: 20, bpm: 140 });
    tracker.push(0.5, 0.5, 0.5, 0.5, 100_000);
    expect(tracker.state.bpm).toBe(0);
  });
});
