/**
 * Works out how fast the music feels from the helper's frames, as a pace factor around 1.
 * Pure: time is passed in. Every array is made once, so `push` and `step` allocate nothing.
 */

/** One step of the onset envelope: 50 a second. */
const BIN_MS = 20;
/** The envelope that is looked at: 9 s. */
const RING = 450;
/** No tempo before this much of it: 4 s. */
const MIN_FILL = 200;
/** The tempo is worked out again every 0.5 s. */
const ANALYSE_EVERY = 25;
/** The longest lag correlated: twice the slowest beat. */
const MAX_LAG = 120;
export const MIN_BPM = 50;
export const MAX_BPM = 200;

/** Bass, mid and treble in the onset envelope. */
const BAND_WEIGHT = [1, 0.7, 0.6] as const;
/** A rise in log level smaller than this is wobble, not an onset. */
const RISE_FLOOR = 0.06;
/** Added inside the log: a share of the band's own mean, so volume cancels, plus a small floor. */
const EPS_SHARE = 0.25;
const EPS_MIN = 0.01;
const SMOOTH = 0.6;
const MEAN_FOLLOW = 0.02;
/** Half width of the local mean that is taken off the envelope. */
const LOCAL = 20;

/**
 * The correlation is averaged over analyses: a plain mean at first, then a leaky one with this time
 * constant, so a passage of busy double-time does not outvote the song around it.
 */
const MEMORY_S = 12;
/**
 * A new song: the newest window has a clear repeat (at least this strong) but its correlation is
 * this unlike the average, this many analyses running. The average then starts again from it.
 */
const CLEAR = 0.2;
const UNLIKE = 0.5;
const UNLIKE_RUNS = 4;

/** The tempo that is easiest to hear, and how wide that preference is in octaves. */
const PRIOR_BPM = 105;
const PRIOR_OCTAVES = 0.9;
/** How many onsets a felt beat usually carries. */
const HITS_PER_BEAT = 2;
/** What a move to double, or to half, the held tempo has to earn. Doubling is the usual mistake. */
const STAY_DOUBLE = 0.7;
const STAY_HALF = 0.2;
/** Analyses for which neither is asked, so an early wrong octave can right itself. */
const OPEN_AT_START = 14;
const OPEN_AFTER_CHANGE = 24;
/** The most of its sureness that is kept from one analysis to the next when a window is unclear. */
const SURE_KEEP = 0.95;
/** A reading less sure than this does not replace the held one. */
const HOLD_SURE = 0.3;

/** The tempo that gives pace 1. */
const UNIT_BPM = 108;
const UNIT_HITS = 3.2;
const BPM_WEIGHT = 0.85;
const HITS_WEIGHT = 0.12;
export const MIN_PACE = 0.6;
export const MAX_PACE = 1.5;
/** Below the first the pace is 1, above the second it is the full target. */
const SURE_FROM = 0.15;
const SURE_TO = 0.55;
/** The target is held until a new one differs by more than this (natural log). */
const HOLD = 0.06;
export const EASE_S = 2.2;

const STALE_MS = 500;
const SILENT_L = 0.01;
const SILENT_MS = 2000;
/** Estimates kept to see whether they agree: 4 s. */
const HISTORY = 8;

export interface PaceState {
  /** Felt tempo, 0 while unknown. */
  bpm: number;
  /** 0 to 1. */
  confidence: number;
  /** Onsets a second. */
  busy: number;
  /** Where the pace is heading. */
  target: number;
  /** The eased factor. */
  pace: number;
  /** Music is arriving. */
  listening: boolean;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const unit = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

/** The pace a felt tempo and busyness ask for, before confidence. */
export function paceFor(bpm: number, hits: number): number {
  if (!(bpm > 0)) return 1;
  const log =
    BPM_WEIGHT * Math.log(bpm / UNIT_BPM) + HITS_WEIGHT * Math.log(clamp(hits, 0.5, 8) / UNIT_HITS);
  return clamp(Math.exp(log), MIN_PACE, MAX_PACE);
}

export class PaceTracker {
  readonly state: PaceState = {
    bpm: 0,
    confidence: 0,
    busy: 0,
    target: 1,
    pace: 1,
    listening: false,
  };

  // The frames' own clock, which takes the jitter out of the arrival times.
  private lastArrival = -Infinity;
  private clock = 0;
  private period = 16;
  private silentSince = NaN;

  // The current bin.
  private bin = 0;
  private count = 0;
  private readonly sum = new Float64Array(3);
  private readonly value = new Float64Array(3);
  private readonly smooth = new Float64Array(3);
  private readonly mean = new Float64Array(3);
  private readonly log = new Float64Array(3);
  private primed = false;

  private readonly ring = new Float64Array(RING);
  private head = 0;
  private filled = 0;
  private sinceAnalysis = 0;

  private readonly raw = new Float64Array(RING);
  private readonly env = new Float64Array(RING);
  private readonly acf = new Float64Array(MAX_LAG + 2);
  /** The averaged correlation and onsets a second, which the tempo is read from. */
  private readonly slow = new Float64Array(MAX_LAG + 2);
  private slowHits = 0;
  private analyses = 0;
  private unlike = 0;
  private open = OPEN_AT_START;
  /** Confidence, let go of slowly. */
  private sure = 0;
  private readonly history = new Float64Array(HISTORY);
  private readonly sorted = new Float64Array(HISTORY);
  private historyCount = 0;
  private historyAt = 0;
  /** The target before confidence, held against small changes. */
  private held = 0;

  reset(): void {
    this.lastArrival = -Infinity;
    this.silentSince = NaN;
    this.clearAnalysis();
    const s = this.state;
    s.target = s.pace = 1;
    s.listening = false;
  }

  private clearAnalysis(): void {
    this.primed = false;
    this.count = 0;
    this.sum.fill(0);
    this.head = this.filled = this.sinceAnalysis = 0;
    this.historyCount = this.historyAt = 0;
    this.slow.fill(0);
    this.slowHits = this.analyses = this.unlike = this.sure = this.held = 0;
    this.open = OPEN_AT_START;
    this.state.bpm = this.state.confidence = this.state.busy = 0;
  }

  /** One frame from the helper: loudness, bass, mid and treble, each 0 to 1. */
  push(l: number, b: number, m: number, t: number, nowMs: number): void {
    if (!Number.isFinite(nowMs)) return;
    const gap = nowMs - this.lastArrival;
    // A long gap is a new start: nothing before it says anything about what follows.
    // A little backwards is jitter.
    const restart = !(gap >= -500 && gap <= SILENT_MS);
    this.lastArrival = nowMs;

    if (unit(l) < SILENT_L) {
      if (Number.isNaN(this.silentSince)) this.silentSince = nowMs;
      else if (nowMs - this.silentSince > SILENT_MS) {
        this.clearAnalysis();
        return;
      }
    } else {
      this.silentSince = NaN;
    }

    if (restart) {
      this.clearAnalysis();
      this.clock = nowMs;
    } else {
      this.period += (clamp(gap, 0, 50) - this.period) * 0.01;
      this.clock += this.period;
      this.clock += (nowMs - this.clock) * 0.05;
      if (Math.abs(nowMs - this.clock) > 150) this.clock = nowMs;
    }

    const bin = Math.floor(this.clock / BIN_MS);
    if (!this.primed && this.count === 0) this.bin = bin;
    if (bin > this.bin) {
      this.closeBin();
      // Bins with no frame hold the last value, so they add no onset.
      const empty = Math.min(bin - this.bin - 1, RING);
      for (let i = 0; i < empty; i += 1) this.add(0);
      this.bin = bin;
    }
    this.sum[0] = (this.sum[0] ?? 0) + unit(b);
    this.sum[1] = (this.sum[1] ?? 0) + unit(m);
    this.sum[2] = (this.sum[2] ?? 0) + unit(t);
    this.count += 1;
  }

  private closeBin(): void {
    if (this.count === 0) return;
    let onset = 0;
    for (let k = 0; k < 3; k += 1) {
      const v = (this.sum[k] ?? 0) / this.count;
      this.sum[k] = 0;
      this.value[k] = v;
      const last = this.primed ? (this.smooth[k] ?? 0) : v;
      const smooth = last + (v - last) * SMOOTH;
      this.smooth[k] = smooth;
      const before = this.primed ? (this.mean[k] ?? 0) : v;
      const mean = before + (smooth - before) * MEAN_FOLLOW;
      this.mean[k] = mean;
      const log = Math.log(smooth + EPS_SHARE * mean + EPS_MIN);
      if (this.primed) {
        const rise = log - (this.log[k] ?? 0) - RISE_FLOOR;
        if (rise > 0) onset += (BAND_WEIGHT[k] ?? 0) * Math.min(rise, 2);
      }
      this.log[k] = log;
    }
    this.primed = true;
    this.count = 0;
    this.add(onset);
  }

  private add(onset: number): void {
    this.ring[this.head] = onset;
    this.head = (this.head + 1) % RING;
    if (this.filled < RING) this.filled += 1;
    this.sinceAnalysis += 1;
    if (this.sinceAnalysis >= ANALYSE_EVERY && this.filled >= MIN_FILL) {
      this.sinceAnalysis = 0;
      this.analyse();
    }
  }

  /** The envelope in time order with its local mean taken off, into `env`. Returns its length. */
  private prepare(): number {
    const n = this.filled;
    const { ring, raw, env } = this;
    for (let i = 0; i < n; i += 1) raw[i] = ring[(this.head - n + i + RING) % RING] ?? 0;
    let window = 0;
    let from = 0;
    let to = 0;
    for (let i = 0; i < n; i += 1) {
      while (to < n && to <= i + LOCAL) window += raw[to++] ?? 0;
      while (from < i - LOCAL) window -= raw[from++] ?? 0;
      env[i] = Math.max(0, (raw[i] ?? 0) - window / (to - from));
    }
    // A short blur, so a hit that falls between two bins still lines up.
    let prev = 0;
    for (let i = 0; i < n; i += 1) {
      const here = env[i] ?? 0;
      env[i] = 0.25 * prev + 0.5 * here + 0.25 * (i + 1 < n ? (env[i + 1] ?? 0) : 0);
      prev = here;
    }
    return n;
  }

  /** Onsets a second: peaks that stand clear of the rest, at least 80 ms apart. */
  private busyness(n: number): number {
    const env = this.env;
    let squares = 0;
    for (let i = 0; i < n; i += 1) squares += (env[i] ?? 0) ** 2;
    const least = Math.max(0.04, 0.6 * Math.sqrt(squares / n));
    let hits = 0;
    let last = -10;
    for (let i = 2; i < n - 2; i += 1) {
      const v = env[i] ?? 0;
      if (v < least || i - last < 4) continue;
      if (v < (env[i - 1] ?? 0) || v < (env[i - 2] ?? 0)) continue;
      if (v <= (env[i + 1] ?? 0) || v < (env[i + 2] ?? 0)) continue;
      hits += 1;
      last = i;
    }
    return hits / ((n * BIN_MS) / 1000);
  }

  /** The correlation at a lag between two whole ones, taking the best of the neighbours. */
  private at(lag: number): number {
    const k = Math.round(lag);
    if (k < 2 || k > MAX_LAG) return 0;
    const a = this.slow;
    return Math.max(0, a[k - 1] ?? 0, a[k] ?? 0, a[k + 1] ?? 0);
  }

  /** How well a beat of `lag` bins explains the envelope, with the preference for mid tempos. */
  private salience(lag: number): number {
    const octaves = Math.log2(60_000 / BIN_MS / lag / PRIOR_BPM) / PRIOR_OCTAVES;
    const support = this.at(lag) + 0.5 * this.at(lag * 2) + 0.25 * this.at(lag / 2);
    return support * Math.exp(-0.5 * octaves * octaves);
  }

  /** Whether the newest correlation is clear and unlike the average of those before it. */
  private differs(): boolean {
    const { acf, slow } = this;
    let top = 0;
    let both = 0;
    let fresh = 0;
    let old = 0;
    for (let k = Math.floor(60_000 / MAX_BPM / BIN_MS); k <= MAX_LAG; k += 1) {
      const a = acf[k] ?? 0;
      const b = slow[k] ?? 0;
      if (a > top) top = a;
      both += a * b;
      fresh += a * a;
      old += b * b;
    }
    return top >= CLEAR && old > 0 && both < UNLIKE * Math.sqrt(fresh * old);
  }

  /** Adds the newest correlation to the average, or starts it again for a new song. */
  private average(hits: number): void {
    this.unlike = this.differs() ? this.unlike + 1 : 0;
    if (this.unlike >= UNLIKE_RUNS) {
      this.unlike = this.analyses = this.historyCount = this.historyAt = 0;
      this.state.bpm = 0;
      this.open = OPEN_AFTER_CHANGE;
    } else if (this.open > 0) {
      this.open -= 1;
    }
    this.analyses += 1;
    const share = Math.max((ANALYSE_EVERY * BIN_MS) / 1000 / MEMORY_S, 1 / this.analyses);
    const { acf, slow } = this;
    for (let k = 0; k < slow.length; k += 1) {
      slow[k] = (slow[k] ?? 0) + ((acf[k] ?? 0) - (slow[k] ?? 0)) * share;
    }
    this.slowHits += (hits - this.slowHits) * share;
  }

  private analyse(): void {
    const n = this.prepare();
    const hits = this.busyness(n);
    const { env, acf } = this;
    let mean = 0;
    for (let i = 0; i < n; i += 1) mean += env[i] ?? 0;
    mean /= n;
    let zero = 0;
    for (let i = 0; i < n; i += 1) zero += ((env[i] ?? 0) - mean) ** 2;
    zero /= n;
    const longest = Math.min(MAX_LAG + 1, n - 50);
    acf.fill(0);
    if (zero > 1e-6) {
      for (let k = 1; k <= longest; k += 1) {
        let r = 0;
        for (let i = k; i < n; i += 1) r += ((env[i] ?? 0) - mean) * ((env[i - k] ?? 0) - mean);
        acf[k] = r / (n - k) / zero;
      }
    }

    this.average(hits);
    const { slow, slowHits: usual } = this;

    const shortest = Math.floor(60_000 / MAX_BPM / BIN_MS);
    const slowest = Math.ceil(60_000 / MIN_BPM / BIN_MS);
    let best = 0;
    let bestScore = 0;
    for (let k = shortest; k <= slowest; k += 1) {
      const r = slow[k] ?? 0;
      if (r <= 0 || r < (slow[k - 1] ?? 0) || r < (slow[k + 1] ?? 0)) continue;
      const score = this.salience(k);
      if (score > bestScore) {
        best = k;
        bestScore = score;
      }
    }

    const s = this.state;
    s.busy = usual;
    // Too few onsets, or nothing that repeats: not sure of anything.
    if (best === 0 || hits < 0.7) {
      this.remember(0);
      s.confidence *= 0.6;
      this.sure *= SURE_KEEP;
      return;
    }

    // Half, the same or double: take what fits the busyness, unless the correlation says not.
    let lag = best;
    let cost = Infinity;
    for (const factor of [0.5, 1, 2]) {
      const near = this.peakNear(best * factor);
      const bpm = 60_000 / (near * BIN_MS);
      if (near === 0 || bpm < MIN_BPM || bpm > MAX_BPM) continue;
      const fit = Math.abs(Math.log2((usual * 60) / bpm / HITS_PER_BEAT));
      const left = 1 - Math.min(1, this.salience(near) / bestScore);
      // An octave jump in the middle of a song is rare, so it has to earn it.
      const from = this.open === 0 && this.state.bpm > 0 ? Math.log2(bpm / this.state.bpm) : 0;
      const stay = Math.abs(Math.abs(from) - 1) < 0.2 ? (from > 0 ? STAY_DOUBLE : STAY_HALF) : 0;
      const total = fit + 1.2 * left + stay;
      if (total < cost) {
        cost = total;
        lag = near;
      }
    }

    const y0 = slow[lag - 1] ?? 0;
    const y1 = slow[lag] ?? 0;
    const y2 = slow[lag + 1] ?? 0;
    const curve = y0 - 2 * y1 + y2;
    const exact = lag + (curve < 0 ? clamp((0.5 * (y0 - y2)) / curve, -0.5, 0.5) : 0);
    this.remember(Math.log2(60_000 / (exact * BIN_MS)));

    // The middle of the recent estimates, and how many of them sit near it.
    const count = this.historyCount;
    let known = 0;
    for (let i = 0; i < count; i += 1) {
      const v = this.history[i] ?? 0;
      if (v === 0) continue;
      let j = known++;
      while (j > 0 && (this.sorted[j - 1] ?? 0) > v) {
        this.sorted[j] = this.sorted[j - 1] ?? 0;
        j -= 1;
      }
      this.sorted[j] = v;
    }
    const middle = this.sorted[known >> 1] ?? 0;
    let near = 0;
    for (let i = 0; i < known; i += 1) {
      if (Math.abs((this.sorted[i] ?? 0) - middle) < 0.09) near += 1;
    }
    const agreement = near / Math.max(4, count);
    const height = unit((y1 - 0.06) / 0.3);
    // A pad or a drone has next to no onsets: whatever repeats in it is not a beat.
    const enough = unit((hits - 0.6) / 0.8);
    s.bpm = 2 ** middle;
    s.confidence = unit(height * agreement * 1.2) * enough;
    this.sure = Math.max(s.confidence, this.sure * SURE_KEEP);
    const wanted = Math.log(paceFor(s.bpm, usual));
    const news = this.held === 0 || Math.abs(wanted - Math.log(this.held)) > HOLD;
    if (news && (this.held === 0 || s.confidence >= HOLD_SURE)) {
      this.held = Math.exp(wanted);
    }
  }

  /** The highest correlation peak within 6% of a lag, or 0. */
  private peakNear(lag: number): number {
    const reach = Math.max(1, Math.round(lag * 0.06));
    const centre = Math.round(lag);
    let best = 0;
    let top = 0;
    for (let k = Math.max(2, centre - reach); k <= Math.min(MAX_LAG, centre + reach); k += 1) {
      const r = this.slow[k] ?? 0;
      if (r <= top || r < (this.slow[k - 1] ?? 0) || r < (this.slow[k + 1] ?? 0)) continue;
      best = k;
      top = r;
    }
    return best;
  }

  private remember(octave: number): void {
    this.history[this.historyAt] = octave;
    this.historyAt = (this.historyAt + 1) % HISTORY;
    if (this.historyCount < HISTORY) this.historyCount += 1;
  }

  /** Eases the pace towards the target. `dt` is real seconds. */
  step(nowMs: number, dt: number): number {
    const s = this.state;
    s.listening =
      nowMs - this.lastArrival <= STALE_MS &&
      !(!Number.isNaN(this.silentSince) && nowMs - this.silentSince > SILENT_MS);
    let target = 1;
    if (s.listening && this.held > 0) {
      const x = unit((this.sure - SURE_FROM) / (SURE_TO - SURE_FROM));
      target = Math.exp(Math.log(this.held) * x * x * (3 - 2 * x));
    }
    s.target = target;
    if (dt > 0) s.pace += (target - s.pace) * (1 - Math.exp(-dt / EASE_S));
    return s.pace;
  }
}
