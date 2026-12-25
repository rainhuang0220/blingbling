# blingbling

**Look at an answer. Blink to choose it. Keep your hands warm.**

I made this because winter was cold and I wanted to study with my hands in my pockets. As a bonus, I stopped reaching for my phone every two questions.

[中文](README.md) · [Templates](examples/) · [Format guide](docs/format.md) · [Contributing](CONTRIBUTING.md)

## Give your agent a deck

Attach your questions and answer key to a coding agent that can run local commands. Copy the prompt below, which includes the repository link.

```text
Read AGENTS.md in this repository.
https://github.com/rainhuang0220/blingbling

Turn my attachments into a single local HTML file that opens directly in practice mode. Preserve wording, order, chapters, answer keys, translations and explanations. Reconcile source numbers with the keys. List missing or conflicting answers separately and do not guess.
Embed all verified questions. Include offline eye controls if possible. If the engine cannot be downloaded, make a lite build and tell me.
Test opening the page offline, grading and saving across a reload. Return the HTML file with counts and exclusions. Keep the material local. Do not upload, publish or overwrite anything.
```

The agent needs access to your material. Use a tool you trust. The resulting file includes the answer key and requires no server or installation.

![Library with three bilingual sample decks](docs/home.png)

## Try it yourself

Open `index.html` in a recent browser. The interface is in Chinese. Choose a sample, use **导入题目** to import a structured [Word](examples/sample.docx), [Excel](examples/sample.xlsx), [JSON](examples/sample.json), [CSV](examples/sample.csv) or [text](examples/sample.txt) file, or choose **手动出题** to write questions by hand. English prompts can include Chinese translations and explanations.

- Click a choice to grade it. For matching, click the right-hand entries in sequence. Click a colored pin to undo a pair.
- Use left and right to navigate, up and down to focus, Space to select and Enter to check. Correct answers advance automatically. Escape cancels a pending jump.
- **错题本** keeps review answers and filters separate. **背诵** shows answers and explanations.
- **眼控** is experimental and available for single-choice and true/false questions only. Start about 50 cm from the screen with even lighting. Follow 13 dots, then look at the answer text. The app may repeat up to three uncertain positions. When the letter turns blue, close both eyes for about 0.4 seconds to select, or half a second at low frame rates. A long closure of about 1.3 seconds opens the menu. **静读** waits for a deliberate blink before highlighting choices.

Use **试选** to run eight ungraded trials. Follow the cue to look at the text first, then at the letters. Each timeout counts, even if a target never locked. The optional JSON report contains only aggregate results. In **方向微调**, tune one direction at a time or use **快速回中** to update the center after moving. Small changes in viewing distance are compensated using relative face size. Calibration lasts for one session. See the [validation guide](docs/eye-validation.md) for test coverage and limitations.

![Synthetic camera test with the top-right option armed](docs/eye.png)

## Build a self-contained file

From the repository root, with Python 3.9+ and Node.js 20+ on your path, run

```sh
python3 tools/offline.py --deck examples/sample.json -o ../practice.html
```

The builder reads UTF-8 JSON, TXT or CSV. It rejects existing destinations and private output inside the repository. Omit `--deck` to keep the public samples. Use `--offline` to require a verified local model cache or `--lite` to skip embedding the vision runtime.

Decks and progress stay in this browser. Export a full backup via the card menu before clearing browser data, moving files or switching browsers. A question-only export excludes personal progress. Camera frames stay on the device. The source and lite editions fetch about 15.4 MB of pinned assets when you first start eye mode. Accuracy varies with camera quality, glare and posture.

[Agent workflow](AGENTS.md) · [Architecture](docs/architecture.md) · [MIT license](LICENSE) · [Third-party dependencies](docs/third-party.md)
