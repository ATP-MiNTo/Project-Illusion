/** Gravity needs this detail level (High) or more. */
export const GRAVITY_DETAIL = 2;
/** How fast the effects fade in and out, per second. About a second and a half to settle. */
const EASE_RATE = 2.5;
const SETTLED = 0.002;

interface Uniform {
  value: number;
}

/**
 * The two object effects as numbers the shaders read: White dwarf (light faces and a bluish halo)
 * and Gravity (the background bends round the shape). Each is eased towards its target, so
 * switching one on or off is a slow fade and never a flash. The uniforms are shared by reference
 * with every material that needs them. Thumbnails use an instance that never steps, so they stay
 * plain.
 */
export class StarFx {
  whiteDwarf = false;
  gravity = false;
  detail = 2;
  /** Faces turn light. */
  readonly face: Uniform = { value: 0 };
  /** The soft halo behind the object. */
  readonly halo: Uniform = { value: 0 };
  /** Gravity bend of the background: 0 to 1. Only runs at High or Max. */
  readonly bend: Uniform = { value: 0 };
  /** 1 while the black hole mirrors the object, so a turning silhouette is baked again. */
  readonly mirror: Uniform = { value: 0 };
  private settlingNow = false;

  get settling(): boolean {
    return this.settlingNow;
  }

  /** Whether the gravity field is needed now (so the object bakes it). */
  get gravityWanted(): boolean {
    return this.gravity && this.detail >= GRAVITY_DETAIL;
  }

  setWhiteDwarf(on: boolean): void {
    this.whiteDwarf = on;
    this.settlingNow = true;
  }

  setGravity(on: boolean): void {
    this.gravity = on;
    this.settlingNow = true;
  }

  setDetail(detail: number): void {
    this.detail = detail;
    this.settlingNow = true;
  }

  /** Eases the values by `dt` real seconds. `hidden` takes the bend away with the object. */
  step(dt: number, hidden: boolean): void {
    const follow = 1 - Math.exp(-dt * EASE_RATE);
    let apart = false;
    apart = this.ease(this.face, this.whiteDwarf ? 1 : 0, follow) || apart;
    apart = this.ease(this.halo, this.whiteDwarf ? 1 : 0, follow) || apart;
    apart = this.ease(this.bend, this.gravityWanted && !hidden ? 1 : 0, follow) || apart;
    this.settlingNow = apart;
  }

  private ease(u: Uniform, target: number, follow: number): boolean {
    const gap = target - u.value;
    if (Math.abs(gap) < SETTLED * 0.5) {
      u.value = target;
      return false;
    }
    u.value += gap * follow;
    return Math.abs(target - u.value) >= SETTLED;
  }
}
