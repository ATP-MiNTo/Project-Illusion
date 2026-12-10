/** The last `capacity` ids seen. A set answers in O(1); a ring forgets the oldest. */
export class SeenIds {
  private readonly set = new Set<string>();
  private readonly ring: (string | undefined)[];
  private next = 0;

  constructor(private readonly capacity = 1000) {
    this.ring = new Array<string | undefined>(capacity);
  }

  has(id: string): boolean {
    return this.set.has(id);
  }

  /** Remembers `id`. Returns false when it was already known. */
  add(id: string): boolean {
    if (this.set.has(id)) return false;
    const old = this.ring[this.next];
    if (old !== undefined) this.set.delete(old);
    this.ring[this.next] = id;
    this.set.add(id);
    this.next = (this.next + 1) % this.capacity;
    return true;
  }

  get size(): number {
    return this.set.size;
  }
}

/** Token bucket: `perSecond` tokens a second up to `burst`. Time is passed in. */
export class TokenBucket {
  private tokens: number;
  private last: number | null = null;

  constructor(
    private readonly perSecond = 10,
    private readonly burst = 30,
  ) {
    this.tokens = burst;
  }

  take(nowMs: number): boolean {
    if (this.last !== null) {
      const elapsed = Math.max(0, nowMs - this.last) / 1000;
      this.tokens = Math.min(this.burst, this.tokens + elapsed * this.perSecond);
    }
    this.last = nowMs;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
