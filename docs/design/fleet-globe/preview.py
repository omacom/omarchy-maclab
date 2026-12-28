"""Bundle the design study for offline review. Uses only the Python standard library."""

from base64 import b64encode
import json
from pathlib import Path
import re

here = Path(__file__).resolve().parent
root = here.parents[2]


def uri(path, mime):
    return f"data:{mime};base64," + b64encode(path.read_bytes()).decode("ascii")


def inline_url(match):
    path = here / match[1]
    mime = {".woff2": "font/woff2", ".webp": "image/webp"}[path.suffix]
    return "url(" + uri(path, mime) + ")"


def bundle():
    html = (here / "index.html").read_text()
    css = re.sub(r"url\(([^)]+)\)", inline_url, (here / "screen.css").read_text())
    html = html.replace('<link rel="stylesheet" href="screen.css">', f"<style>{css}</style>")

    assets = {"earth.jpg": uri(here / "earth.jpg", "image/jpeg")}
    pictures = root / "web/components/fleet/macpics"
    for path in pictures.glob("*.svg"):
        assets[path.name] = uri(path, "image/svg+xml")

    for name in ("globe.js", "fleet.js"):
        script = (here / name).read_text()
        if name == "globe.js":
            script = "window.previewAssets = " + json.dumps(assets) + ";\n" + script
        html = html.replace(f'<script src="{name}"></script>', f"<script>{script}</script>")

    output = root / "dist/fleet-globe.html"
    output.parent.mkdir(exist_ok=True)
    output.write_text(html)
    print(output)


if __name__ == "__main__":
    bundle()
