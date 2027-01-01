# Your object

Status: Built. PRD: [5.2](../PRD.md#52-objects). Spec: [7](../TECH_SPEC.md#7-objects-and-rendering). Related: [objects.md](objects.md), [pickers.md](pickers.md), [settings.md](settings.md), [rich-effects.md](rich-effects.md), [star-look.md](star-look.md).

## Purpose

Import 3D models of your own, `.glb` files, and show each as an object after the six built-in ones.
A fake or hostile file is kept out.

## Data model

- The object id `model:` and eight lower-case hex digits (random), a normal value of the `object`
  setting and of a look. Any other shape falls back alone.
- One record per model in IndexedDB (database `project-illusion`, version 2, store `models`, keyed
  by the id): the cleaned mesh, `{ positions: Float32Array, normals: Float32Array,
  tones: Uint8Array, indices: Uint32Array }`, centred on its bounding box with the farthest vertex
  at radius 1; `name`, at most 40 characters, cleaned with `cleanText` on save and on every read
  ("Your object" when nothing is left); and `order`, which rises with each model added. Never the
  file itself or a date. A record that fails its checks is left out and the others still load. It is
  not part of a settings export.
- At most 12 models and 600,000 triangles together, checked before the name dialog opens and again
  in the transaction that writes.
- `tones`, per vertex, from the material: 2 light (any `emissiveFactor` part above 0.05), 1 dark
  (linear luminance of `baseColorFactor` under 0.12 and no `baseColorTexture`), else 0.
- Limits: a file of 32 MiB, a JSON chunk of 4 MiB, 200,000 triangles and 600,000 source vertices
  counted after node instancing, 10,000 node visits, 10,000 primitive uses and a node depth of 64.
- `modelRevision`: runtime state, which counts the changes of the list in this window.

## Code map

- [text.ts](../../packages/schema/src/text.ts): `cleanText` and `safeName`.
- [model-dust.ts](../../packages/geometry/src/model-dust.ts): `sampleModelDust` (pure).
- [glb.ts](../../packages/geometry/src/glb.ts): `parseGlb` (the strict reader, pure) and
  `checkModelMesh`, with the limits (`modelsFull`).
- [model-store.ts](../../apps/web/src/persistence/model-store.ts): the IndexedDB records and the
  `BroadcastChannel` that tells the other windows which id changed.
- [custom-model.ts](../../apps/web/src/objects/custom-model.ts): the list in the order added,
  `followCustomModels` and `onModelShapes`.
- [model-object.ts](../../apps/web/src/objects/model-object.ts) and
  [placeholder-object.ts](../../apps/web/src/objects/placeholder-object.ts).
- [model-import.ts](../../apps/web/src/app/model-import.ts): the button and the file input.
- [model-menu.ts](../../apps/web/src/app/model-menu.ts): the right-click menu, rename and delete.
- [model-dialog.ts](../../apps/web/src/app/model-dialog.ts): the add, refused and rename dialogs and
  the reasons.
- [pickers.ts](../../apps/web/src/app/pickers.ts): the model tiles (`setModels`).
- [registry.ts](../../apps/web/src/objects/registry.ts): one entry per model, `findObject` and
  `availableObjects`.

## Key flows

1. Customise, Look, Shape: the import button stands right of the eye, also while the object is
   hidden. It is always named "Import your own object".
2. It opens the file picker (`.glb`).
3. A picked file: its size is checked before it is read, then it is parsed. Nothing is stored or
   changed yet. A second file picked meanwhile is ignored.
   - Accepted: "Add your object", with an empty name field whose pale placeholder is a safe name
     made from the file name (`safeName`: "def read().glb" gives "def_read"; "Your object" when
     nothing is left), the line "The file passed the safety check." with the triangle count, Cancel
     and Save. Saving the empty field uses the placeholder's name; Enter saves. Save stores the mesh and name, then commits
     the new id as `object`, and `hidden: false`. If storing fails the dialog stays open and says so.
     The dialog cannot be closed, and its buttons are off, while it is saving.
   - Refused, or not readable: "This file can't be used", the file name, a short reason and one
     sentence, Close and "Choose another file". There is no name field and no Save, and the models
     that are there stay as they are.
4. Right-click on a model's tile (the Menu key and Shift+F10 too) opens a menu at the pointer, or
   at the tile for the keyboard, with Rename and Delete. It neither chooses the tile nor previews
   it. Arrows, Home and End move in it; Escape, Tab or a click outside close it, and the panel or
   overlay stays open. Built-in tiles have no menu.
   - Rename: the name, Cancel and Save. An emptied field keeps the present name.
   - Delete: "Delete <name>?", with Cancel focused. A showing model gives way to the first object.
     The focus then goes to the chosen tile, otherwise to the next one.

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
| `full-count` | You already have 12 objects. Right-click one to delete it. |
| `full-total` | Too many triangles in total (600,000). Right-click one to delete it. |
| `unreadable` (the browser could not read the file) | Can't be read |

5. Every window that draws objects (main, wallpaper, screensaver, settings, overlay) reads the
   models once at start and then only the one another window changed: the stage makes it again if
   it shows it, and only its tile and the looks that use it are drawn again. A rename rebuilds
   nothing.
6. A saved id with no model shows the first object and the saved choice stays; so does a look that
   used a deleted one. While the models are being read nothing is drawn in place of a model; a read
   that takes over 3 s counts as failed, and a later answer is still applied. Random, the tray's
   Next object, the tile warm-up and the settings window's tiles include every model that is ready.
7. Its name is the accessible name of its tile (the tooltip adds "Right-click to rename or
   delete.") and the name in a preset's summary.
8. It is drawn like the cube: same rest pose, Swivel turntable, bob, theme tones by where a surface
   faces, Rainbow, sound hue, White dwarf and Gravity, with shadow, halo and Gravity fields baked
   from its own outline. Faces seen from behind are lit like front faces. It has no travelling
   light.
9. It takes Liquid and Stardust ([rich-effects.md](rich-effects.md)). Liquid shades it as the cube,
   with no travelling light and no edge lines (a model has too many small folds); dark parts keep a
   dark base and glowing parts a bright one. Stardust scatters particles over its triangles by area,
   each drifting inside its own triangle, with rims along feature edges: edges with one triangle, or
   between faces more than 35 degrees apart (corners welded by position). A model with none, such as
   a smooth ball, has no rim and its wisps leave from the surface.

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
- Reset keeps the model, as it keeps presets. Delete data removes them all before the app quits.

## Tests

- [glb.test.ts](../../packages/geometry/src/glb.test.ts): good files, hostile files and a seeded
  fuzz loop.
- [import-object.spec.ts](../../e2e/import-object.spec.ts): the button's place, Save and Cancel,
  two models across a reload and two windows, the menu by mouse and keyboard, the limit, refused
  files, both finishes and the overlay.
- [model-dust.test.ts](../../packages/geometry/src/model-dust.test.ts): the dust sampler.

## Known gaps and decisions

- Colours and textures of the file are not used, only the three tones.
- A settings export or preset can name a model, but carries none.
