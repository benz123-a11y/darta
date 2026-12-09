#!/usr/bin/env python3
"""Run dependency-free game tests with Node.js or macOS JavaScript for Automation."""
from html.parser import HTMLParser
from pathlib import Path
import ast
import json
import re
import shutil
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


class InlineScripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.current = None

    def handle_starttag(self, tag, attrs):
        if tag == "script" and not dict(attrs).get("src"):
            self.current = []

    def handle_data(self, data):
        if self.current is not None:
            self.current.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.current is not None:
            self.scripts.append("".join(self.current))
            self.current = None


def main():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("display") != "standalone" or manifest.get("start_url") != "./":
        sys.exit("The PWA manifest must launch in standalone mode from its app root.")
    if not {"192x192", "512x512"}.issubset({size for icon in manifest["icons"] for size in icon["sizes"].split()}):
        sys.exit("The PWA manifest needs 192x192 and 512x512 icons for Android Chrome.")
    for icon in manifest["icons"]:
        path = ROOT / icon["src"]
        if not path.is_file():
            sys.exit(f"Missing PWA icon: {icon['src']}")
        with path.open("rb") as image:
            header = image.read(24)
        if header[:8] != b"\x89PNG\r\n\x1a\n":
            sys.exit(f"Invalid PNG icon: {icon['src']}")
        width, height = struct.unpack(">II", header[16:24])
        if f"{width}x{height}" not in icon["sizes"].split():
            sys.exit(f"Icon dimensions do not match manifest: {icon['src']}")

    service_worker = (ROOT / "sw.js").read_text(encoding="utf-8")
    precache = re.search(r"const FILES = (\[[^;]+\]);", service_worker)
    if not precache:
        sys.exit("Could not read the service-worker precache list.")
    cached_files = ast.literal_eval(precache.group(1))
    for relative_path in cached_files:
        if not (ROOT / relative_path.removeprefix("./")).exists():
            sys.exit(f"Missing offline-cached file: {relative_path}")
    if "./game.js" not in cached_files or "./stats.js" not in cached_files:
        sys.exit("The offline cache must include the game and statistics modules.")
    if "self.skipWaiting()" in service_worker or "self.clients.claim()" in service_worker:
        sys.exit("Service-worker updates must not replace the worker controlling an open game.")
    if "const CACHE_PREFIX = 'darta-';" not in service_worker or not re.search(
        r"keys\.filter\(k => k\.startsWith\(CACHE_PREFIX\) && k !== CACHE\)", service_worker
    ):
        sys.exit("Activation must remove only older Darta caches.")
    page = (ROOT / "index.html").read_text(encoding="utf-8")
    if '<link rel="manifest" href="manifest.json">' not in page or "serviceWorker.register('sw.js')" not in page:
        sys.exit("The app page must link its manifest and register the service worker.")
    if "location.protocol==='https:'" not in page:
        sys.exit("Service-worker registration must remain restricted to HTTPS (or localhost).")
    if re.search(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]", page):
        sys.exit("The app UI must not contain emoji glyphs.")
    if "fonts.googleapis.com" in page or "fonts.gstatic.com" in page:
        sys.exit("The app should use its system font stack without remote font dependencies.")
    if "repeat(4,minmax(44px,1fr))" not in page:
        sys.exit("Compact mobile screens must keep number-pad targets at least 44px tall.")
    if 'id="undoBtn">Zurück</button>' not in page or 'data-k="0" aria-label="Daneben, 0 Punkte">Daneben</button>' not in page:
        sys.exit("The undo button and explicit zero-score miss input must remain available.")
    if 'id="statsBtn"' not in page or 'data-game-type="checkout"' not in page or 'data-game-type="around"' not in page:
        sys.exit("Home must expose statistics and both playable training modes.")
    if 'id="addBot"' not in page or 'id="botResumeBtn"' not in page or 'data-difficulty' not in page or "length:10" not in page:
        sys.exit("X01 must expose bot addition, ten difficulty choices, and a bot resume control.")
    if "Stufen 1–10: Zieltreffer 15–78 %, Checkout 8–85 %" not in page:
        sys.exit("Bot difficulty scaling must be explained in the player setup.")

    workflow = (ROOT / ".github/workflows/pages.yml").read_text(encoding="utf-8")
    if not re.search(r"(?m)^      - main$", workflow):
        sys.exit("GitHub Pages deployment must run from main with the required scoped permissions.")
    if not re.search(r"(?m)^permissions:\n  contents: read$", workflow) or not re.search(
        r"(?m)^    permissions:\n      pages: write\n      id-token: write$", workflow
    ):
        sys.exit("GitHub Pages permissions must be limited to read-only build access and deploy-only Pages access.")
    if "actions/configure-pages@v5" not in workflow or "actions/upload-pages-artifact@v3" not in workflow or "actions/deploy-pages@v4" not in workflow:
        sys.exit("The Pages workflow must configure, upload, and deploy a Pages artifact.")
    if not re.search(r"(?ms)^  deploy:\n    needs: build\n", workflow):
        sys.exit("Pages deployment must wait for the build job to finish uploading its artifact.")
    if not re.search(r"(?ms)^      - name: Upload Pages artifact\n        uses: actions/upload-pages-artifact@v3\n        with:\n          name: github-pages\n          path: _site$", workflow):
        sys.exit("The Pages build must upload the static app as the github-pages artifact.")
    if not re.search(r"(?ms)^      - name: Deploy to GitHub Pages\n        id: deployment\n        uses: actions/deploy-pages@v4\n        with:\n          artifact_name: github-pages$", workflow):
        sys.exit("Pages deployment must consume the github-pages artifact.")
    stage = re.search(r"(?ms)^      - name: Stage static app\n        run: \|\n((?:          .*\n)+)", workflow)
    if not stage:
        sys.exit("The Pages workflow must explicitly stage the static app.")
    copy = re.search(r"(?m)^          cp (.+) _site/$", stage.group(1))
    if not copy:
        sys.exit("The Pages workflow must copy app files into its static artifact.")
    staged_files = set(copy.group(1).split())
    if staged_files != {path.name for path in ROOT.iterdir() if path.is_file() and path.name in {
        "index.html", "game.js", "stats.js", "sw.js", "manifest.json", "apple-touch-icon.png",
        "icon-192.png", "icon-512.png", "icon-maskable-512.png",
    }}:
        sys.exit("The Pages artifact must contain the complete static app and only its deployable assets.")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    if "Settings → Pages" not in readme or "https://benz123-a11y.github.io/darta/" not in readme or "No manual cache clearing is needed." not in readme:
        sys.exit("Deployment and install documentation must include Pages setup, app URL, and update behavior.")
    print("PWA cache, update lifecycle, and Pages deployment verified.")

    node = shutil.which("node")
    if node:
        subprocess.run(
            [node, "-e", "require('./game.js'); require('./stats.js'); require('./tests/game.test.js')"],
            cwd=ROOT,
            check=True,
        )
        parser = InlineScripts()
        parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        for source in parser.scripts:
            subprocess.run([node, "-e", "new Function(process.argv[1])", source], cwd=ROOT, check=True)
        subprocess.run(
            [node, "-e", "new Function(require('fs').readFileSync('./sw.js', 'utf8'))"],
            cwd=ROOT,
            check=True,
        )
        print(f"Syntax checked {len(parser.scripts)} inline script(s).")
        return

    osascript = shutil.which("osascript")
    if not osascript:
        sys.exit("Install Node.js or run this on macOS with JavaScript for Automation.")

    game = (ROOT / "game.js").read_text(encoding="utf-8")
    stats = (ROOT / "stats.js").read_text(encoding="utf-8")
    tests = (ROOT / "tests/game.test.js").read_text(encoding="utf-8")
    parser = InlineScripts()
    parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
    script = game + "\n" + stats + "\n" + tests
    script += "\n" + "\n".join(f"new Function({json.dumps(source)});" for source in parser.scripts)
    script += f"\nnew Function({json.dumps(service_worker)});"
    script += f"\nconsole.log('Syntax checked {len(parser.scripts)} inline script(s).');"
    subprocess.run([osascript, "-l", "JavaScript", "-e", script], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
