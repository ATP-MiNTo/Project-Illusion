export { FRAME_BOX_HALF, FRAME_BOX_SQUASH, buildFrameBox, frameBoxRoutePoint } from './cube.ts';
export type { FrameBoxMesh } from './cube.ts';
export { MOBIUS_LAP, buildMobius, mobiusSurfacePoint } from './mobius.ts';
export type { MobiusMesh } from './mobius.ts';
export { buildPentagon, buildRhombus, buildSquare } from './ring.ts';
export { buildTriangle } from './triangle.ts';
export { signedArea } from './normalize.ts';
export type { Face, Point, Shade, Shape, ShapeId } from './types.ts';
export {
  DUST_RIM,
  DUST_SPARK,
  DUST_SURFACE,
  DUST_WISP,
  boxCreases,
  boxDustShape,
  boxEdgeDistances,
  flatDustShape,
  mobiusEdgeDistances,
  sampleDust,
  sampleMobiusDust,
  shapeCreases,
} from './finish.ts';
export type { DustEdge, DustParticles, DustQuad, DustShape, Segment } from './finish.ts';
