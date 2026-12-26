"""Build a self-contained blingbling HTML file with Python 3's standard library."""
import argparse
import base64
import gzip
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
MARKER = "/* OFFLINE_PAYLOAD */ null"
ATTRIBUTE = re.compile(r"""([\w:-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)""")


def encode(data):
    return base64.b64encode(data).decode("ascii")


def verified_file(spec, cache, offline):
    url = spec["url"]
    target = cache / url.rsplit("/", 1)[-1]
    exists = target.is_file()
    if exists:
        data = target.read_bytes()
    elif offline:
        raise ValueError("Missing cached file: " + str(target))
    else:
        print("Downloading", url)
        with urlopen(url, timeout=60) as response:
            data = response.read(spec["size"] + 1)
    if len(data) != spec["size"] or hashlib.sha256(data).hexdigest() != spec["sha256"]:
        raise ValueError("Unexpected size or SHA-256 for " + str(target))
    if not exists:
        cache.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as f:
            f.write(data)
    return data


def offline_loader(source, cache, offline):
    if source.count(MARKER) != 1:
        raise ValueError("Expected one offline payload marker in src/vision.js")
    manifest = json.JSONDecoder().raw_decode(source.split("const assets = ", 1)[1])[0]
    if set(manifest) != {"library", "loader", "wasm", "model", "gaze"}:
        raise ValueError("Unexpected vision asset manifest")
    payload = {}
    for key, spec in manifest.items():
        data = verified_file(spec, cache, offline)
        payload[key] = encode(gzip.compress(data, compresslevel=9, mtime=0))
    # Keep upstream notices with a private offline copy.
    notice = ("MediaPipe Tasks Vision 0.10.35 and Face Landmarker float16 v1\n"
              "Google LLC and MediaPipe Authors. Files stored as gzip/base64.\n"
              "WebEyeTrack and BlazeGaze, TensorFlow.js WASM and CPU calibration.\n"
              "The gaze attachment contains both programs and their license notices.\n"
              + "\n".join(item["url"] for item in manifest.values()) + "\n"
              + (ROOT / "docs/Apache-2.0.txt").read_text(encoding="utf-8"))
    prefix = "\n".join("// " + line for line in notice.splitlines())
    return prefix + "\n" + source.replace(MARKER, json.dumps(payload, separators=(",", ":")))


def local_file(ref, directory, suffix):
    parent = (ROOT / directory).resolve()
    candidate = (ROOT / ref).resolve()
    if parent not in candidate.parents or candidate.suffix.lower() != suffix:
        raise ValueError("Unexpected asset path: " + ref)
    return candidate


def replace_attr(tag, name, value):
    # Match complete attribute values. A word such as src inside alt text
    # must not be rewritten even if its value looks like another file path.
    for match in ATTRIBUTE.finditer(tag):
        if match[1].lower() == name:
            text = name + '="' + value + '"' if value else ""
            return tag[:match.start()] + text + tag[match.end():]
    raise ValueError("Missing attribute " + name)


class Page(HTMLParser):
    """Only edit source spans of actual resource tags in the original HTML."""
    CDATA_CONTENT_ELEMENTS = ("script", "style", "textarea", "title")

    def __init__(self, cache, offline, lite=False, bundle=None):
        super().__init__(convert_charrefs=False)
        self.cache = cache
        self.offline = offline
        self.lite = lite
        self.bundle = bundle
        self.samples_count = 0
        self.vision_count = 0
        self.changes = []

    def build(self, source):
        self.lines = [0] + [m.end() for m in re.finditer("\n", source)]
        self.feed(source)
        self.close()
        if self.vision_count != 1:
            raise ValueError("Expected exactly one src/vision.js reference")
        if self.bundle is not None and self.samples_count != 1:
            raise ValueError("Expected exactly one src/samples.js reference")
        pieces = []
        cursor = 0
        for start, end, text in self.changes:
            pieces.extend([source[cursor:start], text])
            cursor = end
        pieces.append(source[cursor:])
        return "".join(pieces)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        rel = (attrs.get("rel") or "").lower().split()
        original = self.get_starttag_text()
        if tag == "script" and attrs.get("src"):
            file = local_file(attrs["src"], "src", ".js")
            if file.name == "samples.js" and self.bundle is not None:
                code = "window.sampleDecks=[];window.bundledDeck=" + self.bundle + ";"
                self.samples_count += 1
            else:
                code = file.read_text(encoding="utf-8")
            if file.name == "vision.js":
                if not self.lite:
                    code = offline_loader(code, self.cache, self.offline)
                self.vision_count += 1
            # A literal close tag inside an external JS string must remain data.
            code = re.sub(r"</(?=script\b)", lambda _: r"<\/", code, flags=re.I)
            updated = replace_attr(original, "src", "") + "\n" + code + "\n"
        elif tag == "link" and "stylesheet" in rel:
            css = local_file(attrs["href"], "src", ".css").read_text(encoding="utf-8")
            updated = "<style>\n" + css + "\n</style>"
        elif tag == "img" or (tag == "link" and "icon" in rel):
            name = "src" if tag == "img" else "href"
            ref = attrs.get(name)
            if not ref or ref.startswith("data:"):
                return
            svg = local_file(ref, "assets", ".svg").read_bytes()
            updated = replace_attr(original, name, "data:image/svg+xml;base64," + encode(svg))
        else:
            return
        line, col = self.getpos()
        start = self.lines[line - 1] + col
        self.changes.append((start, start + len(original), updated))


def normalize_deck(path):
    suffix = path.suffix.lower()
    if suffix not in {".json", ".txt", ".csv"}:
        raise ValueError("--deck 仅支持 .json、.txt 或 .csv 文件")
    if not path.is_file():
        raise ValueError("未找到 --deck 指定的题库文件")
    limit = 5 * 1024 * 1024
    with path.open("rb") as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError("题库大小不能超过 5 MiB")
    try:
        result = subprocess.run(
            ["node", str(ROOT / "tools" / "normalize.cjs"), suffix],
            input=data, capture_output=True, timeout=30, check=False,
        )
    except FileNotFoundError:
        raise ValueError("--deck 需要 Node.js，请先安装 Node.js，无需运行 npm install") from None
    except subprocess.TimeoutExpired:
        raise ValueError("题库校验超时，请检查输入文件") from None
    if result.returncode:
        raise ValueError("题库校验失败：" + result.stderr.decode("utf-8", errors="replace").strip())
    text = result.stdout.decode("utf-8")
    questions = json.loads(text)["deck"]["questions"]
    counts = {kind: 0 for kind in ("mcq", "tf", "fill", "match")}
    for q in questions:
        counts[q["type"]] += 1
    stats = ", ".join(f"{kind}={n}" for kind, n in counts.items())
    # Keep even an HTML parser's raw script tokenizer inside the data string.
    safe = text.translate({ord(c): f"\\u{ord(c):04x}" for c in "<>&\u2028\u2029"})
    return safe, f"{len(questions)} questions ({stats})"


def private_output(target):
    if target is None:
        raise ValueError("--deck 必须显式指定 -o，选择项目目录外的新 HTML 文件")
    path = target.expanduser()
    # Reject aliases into the repository as well as paths written under a
    # repository symlink pointing out of it. Do not follow an existing output.
    lexical = Path(os.path.abspath(path))
    resolved = path.resolve()
    # On case-insensitive filesystems resolve() may preserve a differently
    # capitalized spelling. Compare existing ancestors by identity as well.
    for parent in set(lexical.parents) | set(resolved.parents):
        if parent == ROOT or (parent.is_dir() and parent.samefile(ROOT)):
            raise ValueError("私有题库的输出必须位于公开项目目录外，请修改 -o")
    if path.is_symlink() or path.exists():
        raise ValueError("输出已存在，不会覆盖。请用 -o 指定新的文件名")
    return resolved


def write_html(output, html, private):
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=output.parent, prefix=".blingbling-",
                                         suffix=".tmp", delete=False) as f:
            temp = Path(f.name)
            f.write(html.encode("utf-8"))
        if private:
            # Atomic creation without overwriting a file created during the build.
            try:
                os.link(temp, output)
            except FileExistsError:
                raise ValueError("输出已存在，不会覆盖。请用 -o 指定新的文件名") from None
        else:
            os.replace(temp, output)
    finally:
        if temp is not None and temp.exists():
            temp.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path.home()/".cache"/"blingbling"/"vision-0.10.35")
    parser.add_argument("--offline", action="store_true", help="Only use verified cached files")
    parser.add_argument("--lite", action="store_true", help="Skip embedding eye models. Eye mode loads them on demand")
    parser.add_argument("--deck", type=Path, help="Embed private JSON, TXT or CSV questions. Requires Node.js")
    parser.add_argument("-o", "--output", type=Path, help="HTML destination. Required outside the project for --deck")
    args = parser.parse_args()
    try:
        if args.deck:
            output = private_output(args.output)
        else:
            output = (args.output or ROOT.parent/"blingbling-offline.html").expanduser().resolve()
        if output == (ROOT / "index.html").resolve() or output.suffix.lower() != ".html":
            raise ValueError("Choose an HTML output path other than index.html")
        bundle, stats = normalize_deck(args.deck.expanduser()) if args.deck else (None, None)
        page = Page(args.cache.expanduser().resolve(), args.offline, args.lite, bundle)
        html = page.build((ROOT / "index.html").read_text(encoding="utf-8"))
        notice = (ROOT / "LICENSE").read_text(encoding="utf-8")
        html = html.replace("<!doctype html>", "<!doctype html>\n<!--\n" + notice + "-->", 1)
        write_html(output, html, private=args.deck is not None)
    except (OSError, ValueError, RuntimeError) as error:
        parser.error(str(error))
    if stats:
        print(stats)
    print(f"{output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
