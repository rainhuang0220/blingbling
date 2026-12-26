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

1. [vision.js](../src/vision.js) loads the [pinned detector assets](third-party.md) after camera permission. It checks sizes and SHA-256 before executing either model. Cancelling the last startup aborts pending downloads. A source or lite build can fall back to landmark tracking if the optional WebEyeTrack download is inaccessible.
2. [eye-detail.js](../src/eye-detail.js) keeps one observation in flight. The worker and main-thread fallback share landmarks, iris detail and an optional WebEyeTrack feature vector. Late results cannot cross a camera or view boundary.
3. [calibration.js](../src/calibration.js) aligns calibration points to a moving center. [fusion.js](../src/fusion.js), [projection.js](../src/projection.js) and [personal.js](../src/personal.js) offer alternative estimators for the same input. Follow-up checks use explicit marks. Only repeatable corrections from calibration prompts can change the mapping.
4. [field.js](../src/field.js) checks head movement and transfers between the two columns. It can request additional samples or a second pass through the corners in a different order. A center cue can refresh the offset before each question. The answer key, the reader’s presumed intentions and the eight evaluation targets never train these models.
5. [gaze.js](../src/gaze.js) processes timestamps and eyelid signals separately from the point estimate. [eye.js](../src/eye.js) hit-tests the displayed point against the visible card. The border can outlive permission to confirm. A deliberate wink uses the target acquired before closure. A two-eye gesture is an explicit alternative. The first gesture in quiet mode enables selection. Observation mode disables grading.
6. [eye-trials.js](../src/eye-trials.js) scores eight prompts with a monotonic clock. [trial-archive.js](../src/trial-archive.js) validates completed reports before either storage or download. A single report in `blingbling.eye.last-trial.v1` holds counts, per-target offsets and timings. It is independent of study records and is excluded from deck exports and progress backups.

Camera capture excludes audio. Closing the mode, hiding the tab or leaving the page releases the camera. Camera images, raw sequences, feature vectors and fitted parameters remain in session memory. The app sends none to asset hosts.
