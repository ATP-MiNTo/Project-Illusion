export const PRESET_IDS = ['midnight', 'ember', 'lagoon', 'graphite'] as const;
export type PresetId = (typeof PRESET_IDS)[number];

export interface PresetValues {
  readonly label: string;
  readonly hue: number;
  readonly strength: number;
}

// PLACEHOLDER(owner): preset hue and strength values are not yet chosen by the owner.
export const PRESETS: Readonly<Record<PresetId, PresetValues>> = {
  midnight: { label: 'Midnight', hue: 225, strength: 55 },
  ember: { label: 'Ember', hue: 18, strength: 75 },
  lagoon: { label: 'Lagoon', hue: 185, strength: 65 },
  graphite: { label: 'Graphite', hue: 220, strength: 0 },
};
