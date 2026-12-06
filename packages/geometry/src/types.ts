export type Shade = 'top' | 'left' | 'right' | 'dark';

/**
 * One convex polygon. `pts` is a flat list of x, y pairs, counter-clockwise.
 * `path` holds one value per vertex, 0 to 1, along the route a travelling light takes.
 */
export interface Face {
  readonly pts: readonly number[];
  readonly shade: Shade;
  readonly path?: readonly number[];
}

export type ShapeId = 'triangle' | 'cube' | 'trident' | 'square' | 'pentagon' | 'rhombus';

/**
 * Plain data for one impossible shape. Faces are listed in paint order: later faces cover earlier
 * ones. Paint order is the render-order hint for the impossible join, and a bar that is painted
 * twice is the split hint. The shape is centred on the origin and fits a circle of radius 1, so a
 * spinning shape fits at every angle.
 */
export interface Shape {
  readonly id: ShapeId;
  readonly faces: readonly Face[];
  readonly spins: boolean;
  /** True when faces carry `path` values for a travelling light. */
  readonly hasPath: boolean;
}

export type Point = readonly [number, number];
