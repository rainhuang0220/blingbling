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

The normal quiz is the grading authority. Eye mode filters the current selection to multiple choice and true/false. It returns a confirmed choice to the same grading code. Trial selections, calibration and navigation never submit answers.

1. [vision.js](../src/vision.js) loads the detector only after the user starts eye mode and grants video permission. It checks the byte lengths and SHA-256 values of four fixed assets. See [third-party notices](third-party.md).
2. [eye-detail.js](../src/eye-detail.js) examines small patches around both irises. It measures local contrast, dark regions and glare. Small or noisy patches do not qualify for fine adjustment. The landmark estimate remains available.
3. [gaze.js](../src/gaze.js) builds separate left and right mappings from the center, outer points, intermediate heights and targets near the text. It compares useful travel with measured noise. When full spatial selection is unreliable the UI can group by side or scan the choices.
4. [eye.js](../src/eye.js) checks fixation stability, retries unstable calibration points within a limit, and checks drift at the center. The optional seven-point right-side pass retains the left mapping and rejects unstable updates.
5. A reading zone follows the prompt size. A candidate must stay stable before its letter is highlighted. The selection is latched as the eyes close, so moving the eyes during a blink does not select a neighboring answer. Quiet reading mode requires a deliberate blink before selection starts.

Video is requested without audio. Normal operation stores no frames or calibration samples in browser storage. Exiting eye mode, hiding the tab or leaving the page stops the video tracks. The application does not send camera data or questions to the model hosts.

### What the tests establish

Synthetic inputs cover asymmetric gaze, drift, missing or unstable samples, reading, short blinks and long closures. The optional browser test runs the actual local model against a procedurally drawn face. It checks the calibration and submission path, camera release and the absence of HTTP requests in a self-contained build.

These tests do not measure accuracy on real people. About 50 cm is a starting position. It is not a measured distance or a guaranteed operating range. To assess your own setup, keep the camera, light and posture consistent. In **试选**, target the text for each letter several times. Compare first-pass misses on each side, recalibrate the right side if indicated and repeat. Track missed activations separately from wrong activations. A counter of registered blinks alone cannot measure missed attempts.
