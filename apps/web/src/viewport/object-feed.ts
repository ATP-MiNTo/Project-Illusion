/**
 * Where the object is, for the backgrounds that answer to it: its centre as an offset from the
 * window centre in CSS pixels (y up), its radius in CSS pixels, and how much of it is there, 0
 * (hidden) to 1, eased. The stage writes the live one each frame, in place.
 */
export class ObjectFeed {
  x = 0;
  y = 0;
  radius = 1;
  strength = 1;
}
