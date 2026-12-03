#!/usr/bin/env python3
"""Build a dependency-free Zotero XPI from an explicit source allowlist."""
from pathlib import Path
import json, zipfile
root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'manifest.json').read_text())
output = root / 'dist' / f'retero-{manifest["version"]}.xpi'
output.parent.mkdir(exist_ok=True)
files = ['manifest.json', 'bootstrap.js', 'content/core.js', 'content/plugin.js', 'content/reader.css']
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
    for name in files:
        archive.write(root / name, name)
with zipfile.ZipFile(output) as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == set(files)
print(output)
