# Contributing to blingbling

Open `index.html` to run the app. For camera testing, use a recent browser on a secure origin or a trusted local file. The repository includes only original samples and synthetic fixtures.

## Run the checks

Use Node.js 22 and Python 3.9 or later with `python3` on PATH. Playwright is used only for development.

```sh
npm ci --ignore-scripts
npm test
npm run benchmark:eye
npx --no-install playwright install chromium
npm run test:browser
```

The Node suite checks the parser, command-line builder and gaze logic. The [fixed-seed benchmark](docs/eye-validation.md) gates changes across eight synthetic conditions and three frame rates. Browser checks cover Office imports, all five downloads, keyboard and pointer input, independent reviews, backup isolation, mobile layouts, offline private builds, gaze controls, interrupted startups and inference fallbacks. Set `BLING_CHROME=1` to use a local Chrome installation instead of the Playwright browser.

### Optional detector integration

```sh
python3 tools/offline.py -o ../blingbling-offline.html
npm run test:vision
node tests/vision/full-calibration.cjs ../blingbling-offline.html
node tools/gaze/test.cjs ../blingbling-offline.html
BLING_CAMERA_FPS=5 node tests/vision/practice.cjs ../blingbling-offline.html
```

Use the sample build for this check. It supplies a known first question. The tests exercise both inference backends, intercept model requests with local fixtures, then run the bundled detector with a synthetic video stream offline. No real camera is used. The initial build may fetch the five [verified assets](docs/third-party.md). Add `--offline` to reuse a populated cache without network access.

### Changing the examples

Keep the five [sample files](examples/) equivalent. Run `node tools/templates.cjs` to refresh their download data in `src/templates.js`. The browser test compares each download with its source bytes. The in-app sample decks in `src/samples.js` are separate.

### Proposing changes

- Describe the user-visible problem and the behavior you expect. Add a regression test when fixing a bug.
- Check narrow and desktop layouts. If changing eye controls, include a synthetic reproduction and separate observed behavior from estimates.
- Use anonymous, made-up material. Keep exam content, browser profiles, progress backups, camera images, local paths and generated HTML out of issues and pull requests.
- Keep `src/vision.js`'s asset manifest valid JSON. The Python builder and the browser use it together.
- Preserve local-file operation and existing progress keys. See [architecture](docs/architecture.md) for storage boundaries.

To publish a static demo, host the public checkout with `index.html` at its root and HTTPS enabled. For GitHub Pages, the repository root on the publishing branch can serve as the site source. There is no build step or secret to configure.
