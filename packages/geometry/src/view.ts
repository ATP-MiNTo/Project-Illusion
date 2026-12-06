export type V3 = readonly [number, number, number];

/** An orthographic view: yaw about the vertical axis, then pitch about the horizontal one. */
export class View {
  private readonly cy: number;
  private readonly sy: number;
  private readonly cp: number;
  private readonly sp: number;

  constructor(yawDeg: number, pitchDeg: number) {
    const yaw = (yawDeg * Math.PI) / 180;
    const pitch = (pitchDeg * Math.PI) / 180;
    this.cy = Math.cos(yaw);
    this.sy = Math.sin(yaw);
    this.cp = Math.cos(pitch);
    this.sp = Math.sin(pitch);
  }

  /** Returns x, y on screen and the distance towards the viewer. */
  project(p: V3): [number, number, number] {
    const x1 = p[0] * this.cy + p[2] * this.sy;
    const z1 = -p[0] * this.sy + p[2] * this.cy;
    const y2 = p[1] * this.cp - z1 * this.sp;
    const z2 = p[1] * this.sp + z1 * this.cp;
    return [x1, y2, z2];
  }

  /** True when a face with this outward normal points at the viewer. */
  faces(n: V3): boolean {
    return this.project(n)[2] > 1e-9;
  }
}
