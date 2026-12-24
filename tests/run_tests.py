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
    if any(f not in cached_files for f in ("./game.js", "./stats.js", "./camera-align.js", "./dart-detect.js", "./training-data.js", "./voice.js")):
        sys.exit("The offline cache must include the game, statistics, camera alignment and dart detection modules.")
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
    if 'id="statsBtn"' not in page:
        sys.exit("Home must expose statistics.")
    if "Gewonnene Legs" not in page or "3-Dart-Ø pro Leg" not in page or \
        "darta-stats" not in page or "role=\"img\" aria-label=\"3-Dart-Durchschnitt pro Leg" not in page:
        sys.exit("Player-specific local statistics must show leg wins and an accessible per-leg trend.")
    modes = re.search(r'<div class="seg" id="modes">(.*?)</div>', page)
    if not modes or re.findall(r'data-v="(\d+)"', modes.group(1)) != ["170", "301", "501"] or \
        'data-game-type="checkout"' not in modes.group(1) or "Around the Clock" in page or 'id="trainingModes"' in page:
        sys.exit("The single mode selector must contain 170, 301, 501, and Checkout-Trainer only.")
    if 'id="x01BotChoice"' not in page or 'id="x01Bot"' not in page or "type!=='x01'" not in page or \
        'id="checkoutBotChoice"' not in page or 'id="checkoutBot"' not in page or \
        page.find('id="x01BotChoice"') < page.find('id="modes"') or \
        page.find('id="x01BotChoice"') > page.find('id="names"') or \
        page.find('id="checkoutBotChoice"') < page.find('id="modes"') or \
        page.find('id="checkoutBotChoice"') > page.find('id="names"'):
        sys.exit("X01 and Checkout bot switches must remain within the mode panel.")
    if 'role="img" aria-label="Dartscheibe"' not in page or 'id="brandBoard"' not in page:
        sys.exit("The brand mark must expose an accessible, rendered dartboard SVG.")
    if "color-scheme:dark" not in page or "--bg:#18191b" not in page:
        sys.exit("The app must retain its dark, neutral calculator-inspired surface palette.")
    if "--accent:#d3222a" not in page or "background:var(--accent)" not in page:
        sys.exit("Important actions and selected controls must use the requested red accent.")
    if ':root[data-theme="light"]' not in page or "--accent:#286f2d" not in page or "color-scheme:light" not in page:
        sys.exit("The selectable light theme must replace red accents with dartboard green.")
    if len(re.findall(r'<button[^>]*data-theme-toggle', page)) != 2 or "ls.set('darta-theme',selected)" not in page:
        sys.exit("Home and game must expose accessible theme controls and persist the selected theme.")
    if any(color in page for color in ("#ef8b31", "#cf701e", "#d46b20")):
        sys.exit("The previous orange accent must be fully replaced with red.")
    if 'id="addPl">Spieler hinzufügen</button>' not in page or "#addPl.add{background:var(--card2);border:0;border-left:2px solid var(--accent)" not in page:
        sys.exit("The add-player action must remain a simple, accessible, softly accented button.")
    if ".add-actions button{min-height:48px" not in page:
        sys.exit("The add-player action must remain comfortably touch-sized.")
    if "--r-card:14px;--r-control:10px;--r-inset:8px" not in page:
        sys.exit("The established soft radius hierarchy must remain intact.")
    if "@media(min-width:760px)" not in page or "min-height:44px" not in page:
        sys.exit("The desktop layout and mobile touch target sizing must remain available.")
    if 'class="tot num">${visibleTotal}</div>' not in page or "dartTotal=darts=>darts.reduce((sum,dart)=>sum+rules.value(dart),0)" not in page:
        sys.exit("The existing visit total must show running and completed dart points.")
    if 'id="turnSummary"' in page or "turn-summary" in page:
        sys.exit("Completed visit totals must not be duplicated in a separate display.")
    if "turnTransition?turnTransition.total:0" not in page or "},1000)" not in page:
        sys.exit("Completed visit totals must reset after the one-second transition.")
    if "if(!st||turnTransition)return false" not in page or "botTimer!==null||turnTransition||" not in page:
        sys.exit("Human and bot darts must wait until the visit-total transition ends.")
    if "cancelTurnTransition();cancelBot();if(!rules.undoTurn(st,allowWon))return" not in page:
        sys.exit("Undo must cancel the transition timer before restoring game state.")
    if 'id="dout"' not in page or "Das Leg muss mit einem Doppel enden" in page:
        sys.exit("The Double Out switch must remain while its requested helper text is removed.")
    if 'id="alignOv"' not in page or 'id="alignRetryBtn"' not in page or 'id="alignManualBtn"' not in page:
        sys.exit("Camera alignment failure must offer guidance, retry, and manual calibration.")
    if "DartaCameraAlign.detectBoard" not in page or "acceptAutoCalibration(points)" not in page:
        sys.exit("Initial camera setup must use the local automatic board detector.")
    if "Stelle das Handy ruhig und etwas schräg zur Scheibe auf" not in page or "gleichmäßig beleuchtet" not in page:
        sys.exit("The camera fallback dialog must explain how to reposition for detection.")
    tab_order = [page.find(f'id="tab-{tab}"') for tab in ("cam", "keys", "board")]
    if any(position < 0 for position in tab_order) or tab_order != sorted(tab_order):
        sys.exit("Input tabs must be ordered Camera, Numbers, Board in the document and focus sequence.")
    if "const tabs=['cam','keys','board'];" not in page:
        sys.exit("Arrow-key tab navigation must follow the visible input-tab order.")
    if 'id="addBot"' in page or 'id="botResumeBtn"' not in page or 'data-difficulty' not in page or "length:10" not in page:
        sys.exit("Both bot switches must keep ten difficulty choices and a bot resume control.")
    if "Stufen 1–10: Zieltreffer 15–78 %, Checkout 8–85 %" in page:
        sys.exit("The requested bot-difficulty hint must be removed from player setup.")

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
        "icon-192.png", "icon-512.png", "icon-maskable-512.png", "camera-align.js", "dart-detect.js", "training-data.js", "voice.js",
    }}:
        sys.exit("The Pages artifact must contain the complete static app and only its deployable assets.")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    if "Settings → Pages" not in readme or "https://benz123-a11y.github.io/darta/" not in readme or "No manual cache clearing is needed." not in readme or "## Camera alignment" not in readme:
        sys.exit("Deployment and install documentation must include Pages setup, app URL, and update behavior.")
    print("PWA cache, update lifecycle, and Pages deployment verified.")

    node = shutil.which("node")
    if node:
        subprocess.run(
            [node, "-e", "require('./game.js'); require('./stats.js'); require('./camera-align.js'); require('./dart-detect.js'); require('./training-data.js'); require('./tests/game.test.js'); require('./tests/camera-align.test.js'); require('./tests/dart-detect.test.js'); require('./tests/training-data.test.js'); require('./tests/voice.test.js')"],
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
    camera_align = (ROOT / "camera-align.js").read_text(encoding="utf-8")
    tests = (ROOT / "tests/game.test.js").read_text(encoding="utf-8")
    camera_tests = (ROOT / "tests/camera-align.test.js").read_text(encoding="utf-8")
    parser = InlineScripts()
    parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
    script = game + "\n" + stats + "\n" + camera_align + "\n" + tests + "\n{\n" + camera_tests + "\n}"
    script += "\n" + "\n".join(f"new Function({json.dumps(source)});" for source in parser.scripts)
    script += f"\nnew Function({json.dumps(service_worker)});"
    script += f"\nconsole.log('Syntax checked {len(parser.scripts)} inline script(s).');"
    subprocess.run([osascript, "-l", "JavaScript", "-e", script], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
