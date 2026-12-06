type Listener<T> = (value: T, previous: T) => void;

interface Subscription<S> {
  readonly select: (state: S) => unknown;
  readonly listener: Listener<never>;
  value: unknown;
}

/** A small store. Subscribers fire only when the slice they select changed. */
export class Store<S extends object> {
  private state: S;
  private subs: Subscription<S>[] = [];

  constructor(initial: S) {
    this.state = initial;
  }

  get(): Readonly<S> {
    return this.state;
  }

  set(patch: Partial<S>): void {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof S)[]) {
      if (!Object.is(this.state[key], patch[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.state = { ...this.state, ...patch };
    for (const sub of [...this.subs]) {
      const next = sub.select(this.state);
      if (!Object.is(next, sub.value)) {
        const prev = sub.value;
        sub.value = next;
        (sub.listener as Listener<unknown>)(next, prev);
      }
    }
  }

  /** Selectors must return primitives or stable references. Returns an unsubscribe function. */
  subscribe<T>(
    select: (state: S) => T,
    listener: Listener<T>,
    options: { immediate?: boolean } = {},
  ): () => void {
    const sub: Subscription<S> = {
      select,
      listener,
      value: select(this.state),
    };
    this.subs.push(sub);
    if (options.immediate) listener(sub.value as T, sub.value as T);
    return () => {
      this.subs = this.subs.filter((s) => s !== sub);
    };
  }
}
