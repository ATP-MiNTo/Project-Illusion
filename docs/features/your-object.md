# Your object

Status: Built. PRD: [5.2](../PRD.md#52-objects). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [objects.md](objects.md), [pickers.md](pickers.md), [settings.md](settings.md), [rich-effects.md](rich-effects.md), [star-look.md](star-look.md).

## Purpose

Import one 3D model of your own, a `.glb` file, and show it as a seventh object, "Your object". A
fake or hostile file is kept out.

## Data model

- The object id `custom`, a normal value of the `object` setting and of a look.
- One record in IndexedDB (database `project-illusion`, store `model`): the cleaned mesh,
  `{ positions: Float32Array, normals: Float32Array, tones: Uint8Array, indices: Uint32Array }`,
  centred on its bounding box with the farthest vertex at radius 1, and `name`, at most 40
  characters, cleaned with `cleanText` on save and on every read ("Your object" when nothing is
  left). Never the file itself or a date. It is not part of a settings export.
- `tones`, per vertex, from the material: 2 light (any `emissiveFactor` part above 0.05), 1 dark
  (linear luminance of `baseColorFactor` under 0.12 and no `baseColorTexture`), else 0.
- Limits: a file of 32 MiB, a JSON chunk of 4 MiB, 200,000 triangles and 600,000 source vertices
  counted after node instancing, 10,000 node visits, 10,000 primitive uses and a node depth of 64.
- `modelRevision` and `modelName`: runtime state. The revision counts changes of the shape in this
  window; a new name alone leaves it, so nothing is rebuilt or redrawn for a rename.

## Code map

- [text.ts](../../packages/schema/src/text.ts): `cleanText` and `safeName`.
- [glb.ts](../../packages/geometry/src/glb.ts): `parseGlb` (the strict reader, pure) and
  `checkModelMesh`.
- [model-store.ts](../../apps/web/src/persistence/model-store.ts): the IndexedDB record and the
  `BroadcastChannel` that tells the other windows.
- [custom-model.ts](../../apps/web/src/objects/custom-model.ts): `loading`, `none` or `ready`, and
  `followCustomModel`.
- [model-object.ts](../../apps/web/src/objects/model-object.ts) and
  [placeholder-object.ts](../../apps/web/src/objects/placeholder-object.ts).
- [model-import.ts](../../apps/web/src/app/model-import.ts): the button and the file input.
- [model-dialog.ts](../../apps/web/src/app/model-dialog.ts): the three dialogs and the reasons.
- [registry.ts](../../apps/web/src/objects/registry.ts): the `custom` entry, `findObject` and
  `availableObjects`.

## Key flows

1. Customise, Look, Shape: the import button stands right of the eye, also while the object is
   hidden. It is named "Import your own object", or "Change your own object" when there is one.
2. With no model it opens the file picker (`.glb`). With one it opens "Your object": the name,
   Remove, "Choose another file", Cancel and Save (which only renames; an emptied field keeps the
   present name).
3. A picked file: its size is checked before it is read, then it is parsed. Nothing is stored or
   changed yet. A second file picked meanwhile is ignored.
   - Accepted: "Add your object", with an empty name field whose pale placeholder is a safe name
     made from the file name (`safeName`: "def read().glb" gives "def_read"; "Your object" when
     nothing is left), the line "The file passed the safety check." with the triangle count, Cancel
     and Save. Saving the empty field uses the placeholder's name; Enter saves. Save stores the mesh and name, then commits
     `object: 'custom'` and `hidden: false`. If storing fails the dialog stays open and says so.
     The dialog cannot be closed, and its buttons are off, while it is saving or removing.
   - Refused, or not readable: "This file can't be used", the file name, a short reason and one
     sentence, Close and "Choose another file". There is no name field and no Save, and the model
     that is there stays as it is.
4. Remove deletes the record; a chosen `custom` becomes `triangle`.

| Reason | Shown as |
| --- | --- |
| `not-glb` | Not a real GLB file |
| `broken` | Damaged or tampered file |
| `hidden-data` | Hidden extra data |
| `external` | Links outside the file |
| `unsupported` | Unsupported format |
| `too-large` | Too big (32 MB) |
| `too-detailed` | Too detailed (triangles or vertices) |
| `too-complex` | Too complex (JSON chunk, nodes, primitives or depth) |
| `empty` | No 3D shape |
| `unreadable` (the browser could not read the file) | Can't be read |

5. Every window that draws objects (main, wallpaper, screensaver, settings, overlay) reads the
   model once at start and follows changes: the stage makes a showing model again, and only the
   object tile and the looks that use it are drawn again.
6. With no model, a saved `custom` shows the first object and the saved choice stays. While the
   model is being read nothing is drawn in its place; a read that takes over 3 s counts as failed,
   and a later answer is still applied. The picker tile, Random, the tray's Next
   object and the tile warm-up leave it out until it is ready.
7. Its name is the accessible name and tooltip of its tile and the name in a preset's summary.
8. It is drawn like the cube: same rest pose, Swivel turntable, bob, theme tones by where a surface
   faces, Rainbow, sound hue, White dwarf and Gravity, with shadow, halo and Gravity fields baked
   from its own outline. Faces seen from behind are lit like front faces. It has no travelling
   light and takes no Liquid or Stardust: those tiles are greyed ("Your own object can't use
   Liquid."), the saved `finish` stays and returns with another object.

## Outside calls

None. Nothing is fetched and the file is never sent to the helper or anywhere else.

## Rules and invariants

- The app's own reader, no glTF loader: it reads the JSON and mesh numbers only. Textures,
  samplers, animations, skins, cameras, extras, extensions and names are never read, of an image
  only whether it has a `uri`, and nothing is decoded from them.
- Refused: a file without the `glTF` magic, version 2 and its exact length; chunks out of bounds;
  any chunk but the JSON first and the BIN second; a `uri` in any buffer or image, used or not; any
  required extension (so no compressed meshes); sparse data; any
  index, offset or stride outside its array, view or chunk; numbers that are not finite; a node
  cycle; anything over a limit; a file with no triangle that has an area.
- Counts are checked before anything is allocated for them. The parser never throws.
- The stored mesh is checked again on every read.
- Reset keeps the model, as it keeps presets. Delete data removes it before the app quits.

## Tests

- [glb.test.ts](../../packages/geometry/src/glb.test.ts): good files, hostile files and a seeded
  fuzz loop.
- [import-object.spec.ts](../../e2e/import-object.spec.ts): the button's place, Save and Cancel,
  the name after a reload, rename, remove, refused files and the greyed finishes.

## Known gaps and decisions

- One model at a time. Colours and textures of the file are not used, only the three tones.
- A settings export or preset can name `custom`, but carries no model.
