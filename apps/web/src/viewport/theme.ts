import { Color } from 'three';
import type { Rgb, Theme } from '@pi/colour';

/**
 * Theme colours as Three.js colours, changed in place so shader uniforms that hold these objects
 * follow without rebuilding anything. `version` counts changes.
 */
export class RenderTheme {
  readonly top = new Color();
  readonly left = new Color();
  readonly right = new Color();
  readonly dark = new Color();
  readonly highlight = new Color();
  readonly bgDark = new Color();
  readonly bgMid = new Color();
  readonly bgLine = new Color();
  readonly bgAccent = new Color();
  readonly fraserMid = new Color();
  /** Shade colours in the order of the shader's shade index: top, left, right, dark. */
  readonly shades: readonly Color[] = [this.top, this.left, this.right, this.dark];
  version = 0;
  /** The theme last set, so a caller that borrows the colours for a moment can put it back. */
  current: Theme | null = null;

  set(theme: Theme): void {
    this.current = theme;
    this.put(this.top, theme.top);
    this.put(this.left, theme.left);
    this.put(this.right, theme.right);
    this.put(this.dark, theme.dark);
    this.put(this.highlight, theme.highlight);
    this.put(this.bgDark, theme.bgDark);
    this.put(this.bgMid, theme.bgMid);
    this.put(this.bgLine, theme.bgLine);
    this.put(this.bgAccent, theme.bgAccent);
    this.put(this.fraserMid, theme.fraserMid);
    this.version += 1;
  }

  private put(c: Color, v: Rgb): void {
    c.setRGB(v[0], v[1], v[2]);
  }
}
