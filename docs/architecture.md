# Architecture

blingbling runs as a static browser app. The same classic scripts run from `file://`, a static host or the single-file builder. The project has no application server. The default interface is Chinese. Prompt text, translations and answer explanations are independent fields.

## From material to practice

| Boundary | Responsibility |
| --- | --- |
| [office.js](../src/office.js) | Read selected DOCX or XLSX parts locally, bound archive expansion and convert to text or CSV. Reject formulas and unsupported structures. |
| [io.js](../src/io.js) | Validate and normalize JSON, CSV and text. Both the browser and the CLI use this parser. |
| [library.js](../src/library.js) | Preview and import files, create questions, display decks, export and restore backups. |
| [app.js](../src/app.js) | Map chapters and answer keys, render study and quiz views, grade answers and store independent practice and review states. |
| [offline.py](../tools/offline.py) | Inline scripts, CSS and SVG assets. Optionally embed verified vision resources and replace the public samples with a private deck. |

The browser treats imported content as text. The builder runs [normalize.cjs](../tools/normalize.cjs) with the deck on standard input, escapes characters that could break a script element, then embeds the normalized result. A private build opens its deck directly. The user can return home and import more material.

### Storage

- Browser imports have random IDs. Even identically named imports become separate records in the `decks` object store of the `blingbling` IndexedDB database.
- Public samples have fixed IDs. A bundled deck uses a fingerprint of the ordered, normalized questions. Question IDs reflect their position. Changing the title alone preserves the fingerprint, but changing the question order or content produces a different one.
- A `blingbling.progress.<id>` entry in localStorage holds quiz and review answers, drafts, filters, positions, bookmarks and settings. Reopening a changed record in another tab does not merge progress. A detected conflicting write puts the stale tab into temporary mode. Export that tab before closing it.
- Browsers can scope storage differently for local files. Use backup export and import when changing file paths, origins, devices or browsers. The app does not encrypt exports. A backup contains questions and personal study records. A question-only export omits progress.
- Imported decks and progress belong to the browser. Browser data is never read by the command-line builder. A generated HTML contains the deck and answers in readable form.

## Eye input

The quiz remains responsible for grading. Eye mode is limited to single-choice and true/false questions. It sends a confirmed choice to the same grading code as pointer input. Trial selections, calibration and navigation never submit answers.

1. [vision.js](../src/vision.js) loads the four [pinned detector assets](third-party.md) after camera permission. It verifies byte lengths and SHA-256, then shares immutable blobs across starts on this page. Cancelling the last startup aborts pending requests.
2. [eye-detail.js](../src/eye-detail.js) keeps at most one frame in flight. A Web Worker runs the face detector and measures contrast and glare in two small iris crops. Failure or repeated stale responses switch processing to the main thread. A late frame cannot cross a view or camera session boundary. Worker dispatch can reduce time spent blocking the UI. Capture and messaging still cost time.
3. [calibration.js](../src/calibration.js) estimates separate horizontal and vertical weights for the two eyes using signal range and within-fixation noise. Center measurements at the start, midpoint and end of the 13-step pass define two intervals. Each target is expressed relative to its interpolated center and mapped to the final reference. The extra midpoint is consumed here. The spatial model in [gaze.js](../src/gaze.js) receives 12 aligned groups, including inner targets near the answer text.
4. A bounded correction uses relative image-space eye separation for small viewing-distance changes. The app does not measure physical distance. Large movements suspend selection. A stable, explicit single-point recenter can move the reference within limits. Each direction also has an independent gain and a short calibration. Changes can be undone during the same session. No answer key or presumed reading position trains the model.
5. [eye.js](../src/eye.js) measures the prompt rectangle and handles views, timeouts and cleanup. A four-corner lock requires stable gaze outside the prompt. A sample back inside the prompt immediately revokes confirmation and the blue badge. A neutral outline may remain briefly through jitter. Only a lock present at the start of a deliberate blink can be submitted. Quiet mode uses the first deliberate blink to wake selection.
6. The tracker chooses a 190–460 ms history window from recent frame intervals. It checks closure duration against multiple closed samples and rejects ambiguous gaps. After 300 ms without fresh input the actionable cue expires. Repeated unusable frames or a stopped stream trigger a 4.2 s timeout. Poor vertical separation can switch to horizontal grouping. Poor horizontal separation can switch to timed scanning.
7. [eye-trials.js](../src/eye-trials.js) scores eight prompts against a monotonic clock, including silent misses. A deadline can expire without a blink or a new detection. Counters and median time to the first correct lock are grouped by requested target. Only the four-corner layout supports a spatial breakdown on both axes. A scan result describes timing only.

The camera request excludes audio. Video, sample sequences, per-eye weights and adjustments stay in session memory. Exiting, hiding the tab or leaving the page closes the stream. The app never sends camera frames or questions to the asset hosts. Users can explicitly export a local JSON file with [aggregate trial results](eye-validation.md).
