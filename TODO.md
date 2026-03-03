# City Generator — TODO

## In Progress / Next Up

1. **AV screen service panels**
   The 3 HUD displays inside the AV (nav, status, ambient) should be interactive — tapping them zooms in and opens a fullscreen panel (job coaching, wellness, grocery ordering etc.), mirroring the route scheduling flow.
   - Files: `src/pages/ThreeDPage.jsx` (hitTest handler), `src/renderer3d/StoryRenderer3D.js` (`_buildAVPod()`), new UI panel components, `public/stories/sarah.story.json` (new `ZOOM_TO_UI` nodes)

2. **Detailed service UI panels**
   Build rich fullscreen React panels for:
   - **Pantry** — grocery / meal ordering
   - **Career Coaching** — job listings, resume tools
   - **Job Coaching** — session UI, progress tracking
   Currently only stub `VideoPanel.jsx` and `LMSPanel.jsx` exist.
   - Files: `src/ui/PantryPanel.jsx` (new), `src/ui/CareerPanel.jsx` (new), `src/ui/LMSPanel.jsx` (expand), `src/pages/ThreeDPage.jsx` (`STOP_ACTION_UI` map)

## Completed Recently

- **Camera POV after ride starts**: Switched camera to first-person interior view looking forward over the dashboard when the route starts. Includes zero-lag smooth tracking tied to pod-local coordinates.
- **Fix AV orientation**: Corrected capsule geometry rotation so the pod faces nose-forward instead of sliding sideways during pathfinding.
- **Character Seating Animation**: Added a `sit()` method to `CharacterController3D` using direct FBX bone manipulation (thighs, knees, arms, elbows) to pose characters dynamically on the AV seats, replacing the standing idle.
- **AV Obstacle Avoidance (Dodging)**: Implemented lookahead raycasting in `AVController` to detect blocked lanes from static vehicles. The AV calculates a `targetDodge` offset and smoothly lerps laterally to overtake traffic and return to its lane.

4. **Detailed service UI panels**
   Build rich fullscreen React panels for:
   - **Pantry** — grocery / meal ordering
   - **Career Coaching** — job listings, resume tools
   - **Job Coaching** — session UI, progress tracking
   Currently only stub `VideoPanel.jsx` and `LMSPanel.jsx` exist.
   - Files: `src/ui/PantryPanel.jsx` (new), `src/ui/CareerPanel.jsx` (new), `src/ui/LMSPanel.jsx` (expand), `src/pages/ThreeDPage.jsx` (`STOP_ACTION_UI` map)

5. **Kids sit properly in AV**
   When kids board at the school stop they walk to the AV but are never parented/seated inside it. Apply the same parent-to-pod logic used for Sarah — after the walk completes, reparent kid meshes into `_avPod` at rear-seat positions.
   - Files: `src/renderer3d/StoryRenderer3D.js` (`_spawnKids()`)

6. **Kid FBX models**
   Kids currently reuse the adult character FBX scaled to 0.78. Load dedicated child FBX models instead.
   - Requires: adding kid model entries to `public/info.json`, updating `_spawnKids()` to pass the correct model ID to `charCtrl.getOrCreate()`
   - Files: `src/renderer3d/StoryRenderer3D.js` (`_spawnKids()`), `public/info.json`, `src/core/AssetManager.js`
