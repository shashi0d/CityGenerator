# City Generator — TODO

## In Progress / Next Up

1. **Camera POV after ride starts**
   After route scheduling completes and the AV begins driving, switch the camera to a first-person or close chase POV (inside or just behind the AV) instead of the current wide exterior chase.
   - Files: `src/renderer3d/CameraController.js`, `src/renderer3d/StoryRenderer3D.js` (`startRoute()`), `public/stories/sarah.story.json` (`n5-driving` camera config)

2. **AV screen service panels**
   The 3 HUD displays inside the AV (nav, status, ambient) should be interactive — tapping them zooms in and opens a fullscreen panel (job coaching, wellness, grocery ordering etc.), mirroring the route scheduling flow.
   - Files: `src/pages/ThreeDPage.jsx` (hitTest handler), `src/renderer3d/StoryRenderer3D.js` (`_buildAVPod()`), new UI panel components, `public/stories/sarah.story.json` (new `ZOOM_TO_UI` nodes)

3. **Fix AV orientation during pathfinding**
   The AV capsule body is rotated `z = PI/2` (laid on its side along X), but `AVController` rotates the pod group around Y to face the travel direction — causing the capsule to appear sideways relative to movement.
   - Files: `src/renderer3d/AVController.js`, `src/renderer3d/StoryRenderer3D.js` (`_buildAVPod()`)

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
