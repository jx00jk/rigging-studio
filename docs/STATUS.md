# Rigging Studio: status report

Last updated with the commit that adds this file. All numbers are from runs made in this session.

## Automated tests

`npm test`: 105 pass, 0 fail.

New in this round:
- `tests/pose-edit.test.mjs`: edit turns change only the rest shape (length kept, connected children follow); pose moves and turns never change the rest shape; pose moves follow the parent.
- `tests/save-restore.test.mjs`: project file and GLB round trips keep rest shape, pose, pivot and posed positions; files saved before pose data existed still restore.
- `tests/skin-math.test.mjs`: at bind every skin matrix is the identity; a posed bone deforms vertices by exactly its pose; rebinding after a rest edit restores the identity.

Browser checks (headless Chromium, touch simulated through CDP, not run on a phone):
- Pose mode: dragging the centre moves the bone and leaves the rest shape unchanged; pressing a joint in pose mode changes nothing.
- Edit mode: dragging the view ring changes the rest shape and leaves the pose unchanged.
- Space "world": the X ring follows the world X axis. Pivot "tail": the gizmo centre sits at the posed tail.
- Second finger during a drag: the bone returns to its exact state before the drag.
- Skin after rig edits (4 meshes): rest edit, move, auto weights, normalize, smooth, mirror, parent change, undo. No NaN, no negative weights, no groups for deleted bones, no stale skinned meshes, and undo restores the weights exactly.
- Posed bind is refused with a message; bind at rest works.

## Problems found and fixed

Confirmed (reproduced, then fixed):
- Arcs flipped in unpredictable directions. Cause: the turn angle came from where the view ray hit the ring's plane, which jumps when the ring is nearly edge-on. Fixed: an arc turns by the pointer's movement along the arc on screen (`arcStep`); where the arc is edge-on it does not move.
- Arcs were hard to pick and overlapped. Fixed: the nearest arc wins, and a face-on arc beats an edge-on one under the same finger.
- Tools filled the phone screen. Fixed: default ring size reduced from 78 px to 52 px, with a Small / Medium / Large setting saved on the device.
- Child bone moved opposite to the finger after its parent was turned. Cause: world deltas written into rest coordinates. Fixed (`restMoveFor`).
- Gizmo toggle changed bone shape and position. Cause: classic edit mode drew bones at rest. Fixed.
- Edit-mode arcs changed the pose, which breaks the rule that edit never touches pose. Fixed: edit turns the rest shape.
- Auto weights split a rigid box across three bones. Fixed (rigid islands take one bone). Projects saved earlier keep their old weights until auto weights or bind is run again.
- Binding while posed took the posed shape as rest. Fixed: refused with a warning.
- Pose sync matched bones by list position, not id. Fixed.
- A second finger ended a drag and kept the partial change. Fixed: the gesture is cancelled and undone. `pointercancel` does the same.

Probable (not yet verified on a phone):
- Rotation about the middle leaves a visible gap at joints of jointed bones.
- For very short bones, the gizmo and the joint handles overlap.
- The arc drag and the smaller gizmo were checked with unit tests and the existing browser checks only, not by a browser test of arc direction or on a phone.
- At Small size the trackball band between the centre disk and the rings is almost gone.
- The classic system remains the fallback and was not changed in this round.

## Design decision to confirm

After binding, editing a bone's rest shape moves the mesh with that bone (Blender behaviour). To adopt the new shape as the reference, press bind again in the rest pose.

## Not done yet

- Browser checks in `tests/browser/` run only with Chromium and Playwright; they are not part of `npm test`.
- Testing on a real Android phone. This is the main open item before the app can be called ready for phone use.
- Trackball, group scale and roll are implemented and tested in the browser, but the trackball region has no visible shading; it is marked only by the rings dimming while it is active.
- Group turn and group scale do not move joints that are not joined to the selection.
- README and this report have been updated for the features above, but a full line-by-line review against the spec has not been done.

## Git

- Local tag `restore-before-audit-20261210` marks the state before the audit. Pushing it was refused (HTTP 403), so it exists only locally.
- Stable reference points: `c4644ed` (classic system before gizmo work), `a6c8993` (rigid auto weights), `8ad48b5` (gizmo toggle fix).

## Readiness

Ready for a first phone test of Edit and Pose with the gizmo, bind and skin tools, as long as the tester knows the design decision above and re-binds after changing rest shapes.

Not ready to call the touch behaviour verified until it is tested on a real Android device.
