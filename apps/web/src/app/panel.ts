import { PRESETS, PRESET_IDS } from '@pi/colour';
import type { PresetId } from '@pi/colour';
import { buildTriangle } from '@pi/geometry';
import { INTERVALS, QUALITY_IDS, SIZE_MAX, SIZE_MIN, SIZE_STEP, SPEEDS } from '@pi/schema';
import type { Settings } from '@pi/schema';
import { findBackground } from '../backgrounds/registry.ts';
import { OBJECTS } from '../objects/registry.ts';
import type { AppState, AppStore } from '../store/state.ts';
import { LOW_SPEED_CAP, effectiveBackgroundSpeed, effectiveObjectSpeed } from '../store/state.ts';
import type { Thumbnails } from '../viewport/thumbnails.ts';
import { el, icon, setIcon, svgEl } from './dom.ts';
import { createBackgroundPicker, createObjectPicker } from './pickers.ts';
import { createSlider } from './sliders.ts';

export interface PanelContext {
  readonly store: AppStore;
  readonly thumbs: Thumbnails;
  readonly version: string;
  /** Sets state and saves it. For buttons, and for sliders at the end of a drag. */
  commit(patch: Partial<Settings>): void;
  /** Sets state without saving. For the live preview while a slider is dragged. */
  preview(patch: Partial<AppState>): void;
  /** Colour changed for good: rebuild the thumbnails. */
  colourSettled(): void;
  toggleFullscreen(): void;
  setPanelOpen(open: boolean): void;
}

export interface PanelHandle {
  readonly menu: HTMLElement;
  readonly burger: HTMLButtonElement;
  readonly panel: HTMLElement;
  readonly closeButton: HTMLButtonElement;
  /** Fills in thumbnails and arrows; called when the panel opens. */
  refreshThumbnails(): void;
}

const QUALITY_LABELS: Readonly<Record<string, string>> = {
  auto: 'Auto',
  max: 'Max',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

function speedText(v: number): string {
  return `${String(v)}x`;
}

const SPEED_LIST: readonly number[] = SPEEDS;
const LOW_SPEED_INDEX = SPEED_LIST.indexOf(LOW_SPEED_CAP);
/** Only the whole-number stops carry a label, so the eleven stops fit the width. */
const SPEED_STOPS = SPEEDS.map((v) => (v === 0 || Number.isInteger(v) ? speedText(v) : ''));

function speedIndex(v: number): number {
  const i = SPEED_LIST.indexOf(v);
  return i < 0 ? SPEED_LIST.indexOf(1) : i;
}

/** The logo: the endless triangle from the geometry package, drawn as inline SVG. */
function createLogo(): SVGSVGElement {
  const shape = buildTriangle();
  const svg = svgEl('svg', {
    viewBox: '-1.08 -1.08 2.16 2.16',
    class: 'logo',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const group = svgEl('g', { class: 'logo-spin' });
  for (const f of shape.faces) {
    const pts: string[] = [];
    for (let i = 0; i < f.pts.length; i += 2) {
      pts.push(`${(f.pts[i] ?? 0).toFixed(4)},${(-(f.pts[i + 1] ?? 0)).toFixed(4)}`);
    }
    group.append(svgEl('polygon', { points: pts.join(' '), class: `shade-${f.shade}` }));
  }
  svg.append(group);
  return svg;
}

function iconButton(
  label: string,
  name: Parameters<typeof icon>[0],
  className = '',
): HTMLButtonElement {
  const b = el('button', {
    class: `icon-btn ${className}`.trim(),
    attrs: { type: 'button', 'aria-label': label, title: label },
  });
  b.append(icon(name));
  return b;
}

/** Builds the burger button and the panel, in the exact order of the product requirements. */
export function createPanel(ctx: PanelContext): PanelHandle {
  const { store } = ctx;
  const state = store.get();

  function createSwitch(
    id: string,
    label: string,
    key: 'autoHide' | 'cursorReactions' | 'keyboardReactions',
  ): HTMLElement {
    const input = el('input', {
      class: 'switch-input',
      attrs: { type: 'checkbox', role: 'switch', id },
    });
    input.checked = state[key];
    input.addEventListener('change', () => {
      ctx.commit({ [key]: input.checked });
    });
    store.subscribe(
      (s) => s[key],
      (v) => {
        input.checked = v;
      },
    );
    return el(
      'label',
      { class: 'switch-row', attrs: { for: id } },
      el('span', { class: 'row-label', text: label }),
      input,
      el('span', { class: 'switch-track', attrs: { 'aria-hidden': 'true' } }),
    );
  }

  function createMotion(
    key: 'objectSpeed' | 'backgroundSpeed',
    heldKey: 'objectHeld' | 'backgroundHeld',
    effective: (s: Readonly<AppState>) => number,
  ): HTMLElement {
    const lowCap = (index: number): number =>
      store.get().level === 'low' ? Math.min(index, LOW_SPEED_INDEX) : index;
    const slider = createSlider({
      label: 'Motion',
      className: 'slider-stops',
      min: 0,
      max: SPEEDS.length - 1,
      step: 1,
      value: speedIndex(effective(state)),
      stops: SPEED_STOPS,
      format: (i) => speedText(SPEEDS[i] ?? 1),
      onInput: (v) => {
        const index = lowCap(v);
        const speed = SPEEDS[index] ?? 1;
        if (index !== v) {
          // The stops above 2x cannot be picked while Low holds the speed.
          slider.setValue(index);
          if (speed === effective(store.get())) return;
        }
        ctx.preview({ [heldKey]: false, [key]: speed });
      },
      onChange: (v) => {
        const index = lowCap(v);
        const speed = SPEEDS[index] ?? 1;
        if (index !== v) {
          slider.setValue(index);
          if (speed === effective(store.get())) return;
        }
        ctx.commit({ [key]: speed });
      },
    });
    const note = el('p', {
      class: 'note',
      text: `Held at ${speedText(LOW_SPEED_CAP)} while quality is Low`,
      attrs: { role: 'status' },
    });
    note.hidden = true;
    const root = el('div', { class: 'motion' }, slider.root, note);
    store.subscribe(
      (s) => `${String(effective(s))}|${s.level}|${String(s[key])}`,
      () => {
        const s = store.get();
        const speed = effective(s);
        const low = s.level === 'low';
        slider.setValue(speedIndex(speed));
        slider.setValueText(speedText(speed));
        slider.stopLabels.forEach((stop, i) => {
          const off = low && i > LOW_SPEED_INDEX;
          stop.classList.toggle('is-disabled', off);
          stop.title = off ? `Held at ${speedText(LOW_SPEED_CAP)} while quality is Low` : '';
        });
        note.hidden = !(low && s[key] > LOW_SPEED_CAP);
      },
      { immediate: true },
    );
    return root;
  }

  // 1. Header row: close, logo and name, fullscreen.
  const closeButton = iconButton('Close menu', 'close', 'close-btn');
  const fullscreenButton = iconButton('Enter fullscreen', 'fullscreen');
  const header = el(
    'div',
    { class: 'panel-header' },
    closeButton,
    el(
      'div',
      { class: 'brand' },
      createLogo(),
      el('span', { class: 'brand-name', text: 'Project Illusion' }),
    ),
    fullscreenButton,
  );

  // 3. "Object" heading with the show or hide button.
  const visibilityButton = iconButton('Hide object', 'eye-off');
  const objectHead = el(
    'div',
    { class: 'section-head' },
    el('h2', { class: 'section-title', text: 'Object', attrs: { id: 'object-heading' } }),
    visibilityButton,
  );

  // 4. Object picker.
  const objectPicker = createObjectPicker(ctx.thumbs, (id) => {
    ctx.commit({ object: id });
  });

  // 5. Size slider.
  const size = createSlider({
    label: 'Size',
    min: SIZE_MIN,
    max: SIZE_MAX,
    step: SIZE_STEP,
    value: state.size,
    format: (v) => `${String(Math.round(v * 100))}%`,
    onInput: (v) => {
      ctx.preview({ size: v });
    },
    onChange: (v) => {
      ctx.commit({ size: v });
    },
  });

  // 6. Colour: presets, hue, strength.
  const presetButtons = new Map<PresetId, HTMLButtonElement>();
  const presets = el('div', {
    class: 'presets',
    attrs: { role: 'group', 'aria-label': 'Colour presets' },
  });
  for (const id of PRESET_IDS) {
    const p = PRESETS[id];
    const swatch = el('span', { class: 'swatch' });
    swatch.style.setProperty('--sw-h', String(p.hue));
    swatch.style.setProperty('--sw-s', `${String(Math.round(p.strength * 0.8))}%`);
    const b = el(
      'button',
      { class: 'preset', attrs: { type: 'button', 'aria-pressed': 'false' } },
      swatch,
      el('span', { text: p.label }),
    );
    b.addEventListener('click', () => {
      ctx.commit({ preset: id, hue: p.hue, strength: p.strength });
      ctx.colourSettled();
    });
    presetButtons.set(id, b);
    presets.append(b);
  }
  const hue = createSlider({
    label: 'Hue',
    className: 'slider-hue',
    min: 0,
    max: 360,
    step: 1,
    value: state.hue,
    format: (v) => `${String(Math.round(v))}°`,
    onInput: (v) => {
      ctx.preview({ hue: v });
    },
    onChange: (v) => {
      ctx.commit({ hue: v });
      ctx.colourSettled();
    },
  });
  const strength = createSlider({
    label: 'Strength',
    className: 'slider-strength',
    min: 0,
    max: 100,
    step: 1,
    value: state.strength,
    format: (v) => `${String(Math.round(v))}%`,
    onInput: (v) => {
      ctx.preview({ strength: v });
    },
    onChange: (v) => {
      ctx.commit({ strength: v });
      ctx.colourSettled();
    },
  });
  const colour = el(
    'div',
    { class: 'group', attrs: { role: 'group', 'aria-label': 'Colour' } },
    el('div', { class: 'group-title', text: 'Colour' }),
    presets,
    hue.root,
    strength.root,
  );

  // Motion sliders: eleven steps, with 4x and 8x held back while quality is Low.
  const objectMotion = createMotion('objectSpeed', 'objectHeld', effectiveObjectSpeed);
  const backgroundMotion = createMotion(
    'backgroundSpeed',
    'backgroundHeld',
    effectiveBackgroundSpeed,
  );

  // 8. Rotation button.
  const rotationText = el('span', { text: 'Clockwise' });
  const rotation = el(
    'button',
    { class: 'wide-btn', attrs: { type: 'button' } },
    icon('rotate'),
    el('span', { class: 'wide-btn-label', text: 'Rotation' }),
    rotationText,
  );
  rotation.addEventListener('click', () => {
    ctx.commit({ spin: store.get().spin === 'cw' ? 'ccw' : 'cw' });
  });

  // 10. Background picker.
  const backgroundPicker = createBackgroundPicker(ctx.thumbs, (id) => {
    ctx.commit({ background: id });
  });

  // Direction button. Its label comes from the active background.
  const directionLabel = el('span', { class: 'wide-btn-label', text: 'Direction' });
  const directionText = el('span');
  const direction = el(
    'button',
    { class: 'wide-btn', attrs: { type: 'button' } },
    icon('direction'),
    directionLabel,
    directionText,
  );
  direction.addEventListener('click', () => {
    ctx.commit({
      backgroundDirection: store.get().backgroundDirection === 'forward' ? 'reverse' : 'forward',
    });
  });

  // 13. Performance: quality and update interval.
  let lastQualityIndex = QUALITY_IDS.indexOf(state.quality);
  const quality = createSlider({
    label: 'Quality',
    className: 'slider-stops',
    min: 0,
    max: QUALITY_IDS.length - 1,
    step: 1,
    value: lastQualityIndex,
    stops: QUALITY_IDS.map((q) => QUALITY_LABELS[q] ?? q),
    format: () => '',
    onInput: (v) => {
      let index = v;
      const maxIndex = QUALITY_IDS.indexOf('max');
      if (index === maxIndex && !store.get().maxAllowed) {
        // The slider passes over a greyed Max, in the direction of travel.
        index = lastQualityIndex < maxIndex ? maxIndex + 1 : maxIndex - 1;
        quality.setValue(index);
      }
      lastQualityIndex = index;
      ctx.preview({ quality: QUALITY_IDS[index] ?? 'auto' });
    },
    onChange: (v) => {
      const index =
        v === QUALITY_IDS.indexOf('max') && !store.get().maxAllowed ? lastQualityIndex : v;
      ctx.commit({ quality: QUALITY_IDS[index] ?? 'auto' });
    },
  });
  const qualityNote = el('p', { class: 'note', attrs: { role: 'status' } });
  qualityNote.hidden = true;
  const interval = createSlider({
    label: 'Update interval',
    className: 'slider-stops',
    min: 0,
    max: INTERVALS.length - 1,
    step: 1,
    value: INTERVALS.indexOf(state.interval),
    stops: INTERVALS.map(String),
    format: () => '',
    onInput: () => {
      // The interval only matters once chosen.
    },
    onChange: (v) => {
      ctx.commit({ interval: INTERVALS[v] ?? 15 });
    },
  });

  // 14. Bottom: figures, auto-hide, footer.
  const cpuText = el('span', { class: 'figure-value', text: '--' });
  const memoryText = el('span', { class: 'figure-value', text: '--' });
  const figures = el(
    'div',
    { class: 'figures', attrs: { role: 'group', 'aria-label': 'System readings' } },
    el('div', { class: 'figure' }, el('span', { class: 'figure-label', text: 'CPU' }), cpuText),
    el(
      'div',
      { class: 'figure' },
      el('span', { class: 'figure-label', text: 'Memory' }),
      memoryText,
    ),
  );
  const autoHideRow = createSwitch('auto-hide', 'Auto-hide menu button', 'autoHide');
  const cursorRow = createSwitch('cursor-reactions', 'Cursor', 'cursorReactions');
  const keyboardRow = createSwitch('keyboard-reactions', 'Keyboard', 'keyboardReactions');
  const wakeText = el('span', { class: 'footer-wake', attrs: { role: 'status' } });
  const fullscreenNote = el('p', { class: 'note', attrs: { role: 'status' } });
  fullscreenNote.hidden = true;
  const footer = el(
    'footer',
    { class: 'panel-footer' },
    wakeText,
    el('span', { class: 'footer-version', text: `v${ctx.version}` }),
  );

  // Page row: the page title and the button that swaps pages. Header and bottom stay fixed.
  const pageTitle = el('h2', { class: 'page-title', attrs: { id: 'page-title' } });
  const pageToggle = iconButton('Show motion and effects', 'chevron-right', 'page-toggle');
  const pageBar = el('div', { class: 'page-bar' }, pageTitle, pageToggle);

  const group = (title: string, headingId: string, ...children: Node[]): HTMLElement =>
    el(
      'section',
      { class: 'section', attrs: { 'aria-labelledby': headingId } },
      el(
        'div',
        { class: 'section-head' },
        el('h3', { class: 'section-title', text: title, attrs: { id: headingId } }),
      ),
      ...children,
    );

  const shapesPage = el(
    'div',
    { class: 'page page-from-left', attrs: { id: 'page-shapes' } },
    el(
      'section',
      { class: 'section', attrs: { 'aria-labelledby': 'object-heading' } },
      objectHead,
      objectPicker.root,
      size.root,
      colour,
    ),
    el('hr', { class: 'separator' }),
    group('Background', 'background-heading', backgroundPicker.root),
  );
  const motionPage = el(
    'div',
    { class: 'page page-from-right', attrs: { id: 'page-motion' } },
    group('Object', 'object-motion-heading', objectMotion, rotation),
    el('hr', { class: 'separator' }),
    group('Background', 'background-motion-heading', backgroundMotion, direction),
    el('hr', { class: 'separator' }),
    group('Reactions', 'reactions-heading', cursorRow, keyboardRow),
    el('hr', { class: 'separator' }),
    group('Performance', 'performance-heading', quality.root, qualityNote, interval.root, figures),
  );
  motionPage.hidden = true;

  const panel = el(
    'aside',
    { class: 'panel', attrs: { id: 'panel', 'aria-label': 'Menu', inert: '' } },
    header,
    el('hr', { class: 'separator' }),
    pageBar,
    el('div', { class: 'pages' }, shapesPage, motionPage),
    el('div', { class: 'panel-bottom' }, autoHideRow, fullscreenNote, footer),
  );

  const burger = iconButton('Open menu', 'burger', 'burger');
  burger.setAttribute('aria-expanded', 'false');
  burger.setAttribute('aria-controls', 'panel');
  const menu = el('div', { class: 'menu', attrs: { 'data-menu': '' } }, burger, panel);

  closeButton.addEventListener('click', () => {
    ctx.setPanelOpen(false);
  });
  burger.addEventListener('click', () => {
    ctx.setPanelOpen(true);
  });
  fullscreenButton.addEventListener('click', () => {
    ctx.toggleFullscreen();
  });
  pageToggle.addEventListener('click', () => {
    ctx.preview({ page: store.get().page === 'shapes' ? 'motion' : 'shapes' });
  });
  visibilityButton.addEventListener('click', () => {
    ctx.commit({ hidden: !store.get().hidden });
  });

  // State to the panel. Each subscription fires only when its slice changed.
  store.subscribe(
    (s) => s.panelOpen,
    (open) => {
      panel.classList.toggle('is-open', open);
      menu.classList.toggle('is-open', open);
      panel.toggleAttribute('inert', !open);
      burger.setAttribute('aria-expanded', String(open));
      if (open) objectPicker.layout();
    },
  );
  store.subscribe(
    (s) => s.page,
    (page, previous) => {
      const onShapes = page === 'shapes';
      const label = onShapes ? 'Show motion and effects' : 'Show shapes and colour';
      pageTitle.textContent = onShapes ? 'Shapes & colour' : 'Motion & effects';
      pageToggle.setAttribute('aria-label', label);
      pageToggle.title = label;
      pageToggle.classList.toggle('is-flipped', !onShapes);
      shapesPage.hidden = !onShapes;
      motionPage.hidden = onShapes;
      // The picker measures its arrows, which needs the page to be visible.
      if (onShapes && page !== previous) objectPicker.layout();
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.object,
    (id) => {
      objectPicker.select(id);
      const entry = OBJECTS.find((o) => o.id === id);
      const spins = entry?.spinning ?? false;
      rotation.disabled = !spins;
      rotation.title = spins ? 'Switch the spin direction' : 'This object does not spin';
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.background,
    (id) => {
      backgroundPicker.select(id);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.hidden,
    (hidden) => {
      const label = hidden ? 'Show object' : 'Hide object';
      visibilityButton.setAttribute('aria-label', label);
      visibilityButton.title = label;
      setIcon(visibilityButton, hidden ? 'eye' : 'eye-off');
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.size,
    (v) => {
      size.setValue(v);
      size.setValueText(`${String(Math.round(v * 100))}%`);
    },
  );
  store.subscribe(
    (s) => `${String(s.hue)}|${String(s.strength)}`,
    () => {
      const s = store.get();
      hue.setValue(s.hue);
      hue.setValueText(`${String(Math.round(s.hue))}°`);
      strength.setValue(s.strength);
      strength.setValueText(`${String(Math.round(s.strength))}%`);
      for (const [id, b] of presetButtons) {
        const p = PRESETS[id];
        b.setAttribute('aria-pressed', String(p.hue === s.hue && p.strength === s.strength));
      }
      panel.style.setProperty('--hue', String(s.hue));
      panel.style.setProperty('--strength', String(s.strength / 100));
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.background}|${s.backgroundDirection}`,
    () => {
      const s = store.get();
      const labels = findBackground(s.background).direction;
      direction.disabled = !labels;
      direction.title = labels ? 'Switch the direction' : 'This background has no direction';
      directionText.textContent = labels ? labels[s.backgroundDirection] : '';
      direction.setAttribute(
        'aria-label',
        labels ? `Direction: ${labels[s.backgroundDirection]}` : 'Direction',
      );
      direction.classList.toggle(
        'is-ccw',
        labels !== undefined && s.backgroundDirection === 'reverse',
      );
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.spin,
    (spin) => {
      rotationText.textContent = spin === 'cw' ? 'Clockwise' : 'Counter-clockwise';
      rotation.classList.toggle('is-ccw', spin === 'ccw');
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => `${s.quality}|${s.level}|${String(s.maxAllowed)}|${String(s.maxDegraded)}`,
    () => {
      const s = store.get();
      const index = QUALITY_IDS.indexOf(s.quality);
      lastQualityIndex = index;
      quality.setValue(index);
      const levelLabel = QUALITY_LABELS[s.level] ?? s.level;
      quality.setValueText(
        s.quality === 'auto' ? `Auto (${levelLabel})` : (QUALITY_LABELS[s.quality] ?? s.quality),
      );
      const maxStop = quality.stopLabels[QUALITY_IDS.indexOf('max')];
      maxStop?.classList.toggle('is-disabled', !s.maxAllowed);
      if (maxStop) {
        maxStop.title = s.maxAllowed ? '' : 'Max needs mains power';
      }
      qualityNote.hidden = !s.maxDegraded;
      qualityNote.textContent = s.maxDegraded
        ? s.power === 'battery'
          ? 'Max needs mains power. Running High on battery.'
          : 'Max needs confirmed mains power. Running High until it is known.'
        : '';
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.interval,
    (v) => {
      interval.setValue(INTERVALS.indexOf(v));
      interval.setValueText(`${String(v)} s`);
    },
    { immediate: true },
  );
  // The interval controls show only in Auto. The saved interval still applies in manual modes.
  store.subscribe(
    (s) => s.quality === 'auto',
    (auto) => {
      interval.setHidden(!auto);
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.cpu,
    (v) => {
      cpuText.textContent = v === null ? '--' : `${String(Math.round(v))}%`;
    },
  );
  store.subscribe(
    (s) => s.memory,
    (v) => {
      memoryText.textContent = v === null ? '--' : `${String(Math.round(v))}%`;
    },
  );
  store.subscribe(
    (s) => `${s.wake}|${s.wakeNote}`,
    () => {
      const s = store.get();
      const status: Record<AppState['wake'], string> = {
        pending: 'Screen awake: checking',
        on: 'Screen awake: on',
        off: 'Screen awake: off',
        refused: 'Screen awake: refused',
        unsupported: 'Screen awake: unavailable',
      };
      wakeText.textContent = s.wakeNote ? `${status[s.wake]} (${s.wakeNote})` : status[s.wake];
    },
    { immediate: true },
  );
  store.subscribe(
    (s) => s.fullscreen,
    (on) => {
      const label = on ? 'Exit fullscreen' : 'Enter fullscreen';
      fullscreenButton.setAttribute('aria-label', label);
      fullscreenButton.title = label;
      setIcon(fullscreenButton, on ? 'fullscreen-exit' : 'fullscreen');
    },
  );
  store.subscribe(
    (s) => s.fullscreenNote,
    (note) => {
      fullscreenNote.hidden = note === '';
      fullscreenNote.textContent = note;
    },
  );

  return {
    menu,
    burger,
    panel,
    closeButton,
    refreshThumbnails() {
      objectPicker.refreshImages();
      backgroundPicker.refreshImages();
      objectPicker.layout();
    },
  };
}
