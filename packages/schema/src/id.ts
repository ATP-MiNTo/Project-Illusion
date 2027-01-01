/** The shape of a preset id. The tray and the stream carry ids, so they stay this plain. */
export const LOOK_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

/** The id of one of the person's own models: `model:` and eight lower-case hex digits. */
export type ModelId = `model:${string}`;
export const MODEL_ID_PATTERN = /^model:[0-9a-f]{8}$/;

export function isModelId(value: unknown): value is ModelId {
  return typeof value === 'string' && MODEL_ID_PATTERN.test(value);
}
