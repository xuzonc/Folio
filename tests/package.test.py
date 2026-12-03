"""Check the manifest fields enforced by the installed Zotero loader."""
import json, zipfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]
manifest=json.loads((root/'manifest.json').read_text())
app=manifest['applications']['zotero']
for field in ('id','update_url','strict_min_version','strict_max_version'):
    assert app.get(field), f'Missing required field: {field}'
assert app['update_url'].startswith('https:'), 'Zotero requires secure update URLs'
assert app['strict_min_version']=='10.0.9'
assert app['strict_max_version']=='10.*'
assert (root/'bootstrap.js').is_file()
with zipfile.ZipFile(root/'dist'/f'retero-{manifest["version"]}.xpi') as archive:
    assert archive.testzip() is None
    assert json.loads(archive.read('manifest.json'))==manifest
    assert 'bootstrap.js' in archive.namelist()
    assert all(not name.startswith('/') for name in archive.namelist())
# Check mandatory requirements against the local installed loader rather than assumptions.
local=Path('/Applications/Zotero.app/Contents/Resources/omni.ja')
if local.exists():
    with zipfile.ZipFile(local) as archive:
        loader=archive.read('modules/Extension.sys.mjs').decode()
        for field in ('id','update_url','strict_max_version'):
            assert f'applications.zotero.{field} not provided' in loader
print('PASS: required Zotero manifest fields, HTTPS updates, target version, XPI contents, installed loader requirements')
