import { el } from './dom.ts';

let counter = 0;

export interface SliderOptions {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly format: (value: number) => string;
  readonly className?: string;
  /** Labelled stops under the track, for the quality and interval sliders. */
  readonly stops?: readonly string[];
  /** A tick under the track at this value (min to max), for one slider that has a threshold. */
  readonly mark?: number;
  /** Live preview while dragging. No storage write. */
  readonly onInput: (value: number) => void;
  /** At the end of the drag, or on a key step. This is where values are saved. */
  readonly onChange: (value: number) => void;
}

export interface SliderHandle {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  readonly valueText: HTMLElement;
  readonly stopLabels: readonly HTMLElement[];
  setValue(value: number): void;
  setValueText(text: string): void;
  setDisabled(disabled: boolean): void;
  setHidden(hidden: boolean): void;
}

/** A native range slider with a label and a value read-out. */
export function createSlider(o: SliderOptions): SliderHandle {
  counter += 1;
  const id = `slider-${counter}`;
  const input = el('input', {
    class: 'range',
    attrs: {
      id,
      type: 'range',
      min: String(o.min),
      max: String(o.max),
      step: String(o.step),
      value: String(o.value),
    },
  });
  const valueText = el('output', {
    class: 'row-value',
    attrs: { for: id },
    text: o.format(o.value),
  });
  const head = el(
    'div',
    { class: 'row-head' },
    el('label', { class: 'row-label', text: o.label, attrs: { for: id } }),
    valueText,
  );
  const root = el('div', { class: `slider ${o.className ?? ''}`.trim() }, head);
  if (o.mark !== undefined && o.max > o.min) {
    const tick = el('span', { class: 'range-mark', attrs: { 'aria-hidden': 'true' } });
    tick.style.setProperty('--at', String((o.mark - o.min) / (o.max - o.min)));
    root.append(el('div', { class: 'range-wrap' }, input, tick));
  } else {
    root.append(input);
  }
  const stopLabels: HTMLElement[] = [];
  if (o.stops) {
    root.classList.add('has-stops');
    const stops = el('div', { class: 'stops', attrs: { 'aria-hidden': 'true' } });
    const last = o.stops.length - 1;
    o.stops.forEach((text, i) => {
      const s = el('span', { class: 'stop', text });
      s.style.setProperty('--at', String(last > 0 ? i / last : 0));
      stops.append(s);
      stopLabels.push(s);
    });
    root.append(stops);
  }
  const read = (): number => Number(input.value);
  input.addEventListener('input', () => {
    o.onInput(read());
  });
  input.addEventListener('change', () => {
    o.onChange(read());
  });
  return {
    root,
    input,
    valueText,
    stopLabels,
    setValue(value) {
      input.value = String(value);
    },
    setValueText(text) {
      valueText.textContent = text;
    },
    setDisabled(disabled) {
      input.disabled = disabled;
      root.classList.toggle('is-disabled', disabled);
    },
    setHidden(hidden) {
      root.hidden = hidden;
    },
  };
}
