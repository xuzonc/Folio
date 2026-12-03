#!/usr/bin/env python3
"""Run the real Zotero application in a fresh profile, never the user's library.
Usage: python3 tests/run_zotero_integration.py --article /path/to/public-paper.pdf
"""
import argparse, base64, hashlib, json, shutil, subprocess, tempfile, zipfile
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument('--article',type=Path,required=True,help='Read-only public PDF used to compare native paragraph boundaries')
parser.add_argument('--report-suffix',default='',choices=['','-public'])
parser.add_argument('--capture',action='store_true',help='Capture a screenshot in the isolated test directory')
parser.add_argument('--expected-figures',type=int,default=0)
parser.add_argument('--executable',default='/Applications/Zotero.app/Contents/MacOS/zotero')
args=parser.parse_args()
assert args.article.is_file()
root=Path(__file__).resolve().parents[1]
base=Path(tempfile.mkdtemp(prefix='paperloom-integration-'))
profile=base/'profile';data=base/'data';(profile/'extensions').mkdir(parents=True);data.mkdir()
shutil.copyfile(root/'tests/fixtures/reader-fixture.pdf',base/'fixture.pdf')
shutil.copyfile(args.article,base/'article.pdf')
manifest=json.loads((root/'manifest.json').read_text())
prefs={'extensions.zotero.useDataDir':True,'extensions.zotero.dataDir':str(data),'extensions.zotero.firstRun':False,'extensions.zotero.automaticScraperUpdates':False,'extensions.zotero.httpServer.enabled':False,'extensions.autoDisableScopes':0,'extensions.enabledScopes':15,'browser.shell.checkDefaultBrowser':False}
(profile/'user.js').write_text('\n'.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});' for k,v in prefs.items()))
files=['manifest.json','bootstrap.js','content/core.js','content/plugin.js','content/reader.css']
with zipfile.ZipFile(profile/'extensions/retero@local.reader.xpi','w',zipfile.ZIP_DEFLATED) as archive:
 for name in files:
  content=(root/name).read_text()
  if name=='bootstrap.js':
   hook=f'''  try {{await ReteroScope.Retero.startup(); Services.scriptloader.loadSubScript({json.dumps((root/'tests/integration-harness.js').as_uri())},{{ReteroScope,setTimeout,Ci:Components.interfaces,capture:{json.dumps(args.capture)},expectedFigures:{args.expected_figures},testRoot:{json.dumps(str(base))}}});}} catch(e) {{await Zotero.File.putContentsAsync({json.dumps(str(base/'result.json'))},JSON.stringify({{pass:false,error:String(e),stack:e.stack}}));Services.startup.quit(2);}}'''
   assert '  await ReteroScope.Retero.startup();' in content
   content=content.replace('  await ReteroScope.Retero.startup();',hook)
  archive.writestr(name,content)
print(f'Isolated test directory: {base}',flush=True)
with (base/'process.log').open('w') as log:
 try:
  proc=subprocess.run([args.executable,'-no-remote','-profile',str(profile),'-headless','-purgecaches','-ZoteroDebugText'],stdout=log,stderr=subprocess.STDOUT,timeout=180)
 except subprocess.TimeoutExpired:
  raise SystemExit(f'Test timed out; see {base}/process.log')
if not (base/'result.json').is_file():
 raise SystemExit(f'Zotero exited with code {proc.returncode} before writing the report; see {base}/process.log')
result=json.loads((base/'result.json').read_text())
if result.get('capture'):
 (base/result['capture']).write_bytes(base64.b64decode((base/'reader-preview.b64').read_text(),validate=True))
result['pluginVersion']=manifest['version'];result['testMode']='Real Zotero headless / fresh isolated profile, no document translation requests'
package=root/'dist'/f'retero-{manifest["version"]}.xpi'
with zipfile.ZipFile(package) as archive:
 for name in files:assert archive.read(name)==(root/name).read_bytes(),name
result['packageSHA256']=hashlib.sha256(package.read_bytes()).hexdigest()
result['releaseSourceMatchesTestedSource']=True
result['processExitCode']=proc.returncode
output=root/'tests/reports'/f'zotero-10.0.9-v{manifest["version"]}{args.report_suffix}.json'
output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
print(f'{sum(c["pass"] for c in result.get("checks",[]))}/{len(result.get("checks",[]))} checks passed; report: {output}')
if not result.get('pass'):raise SystemExit(json.dumps(result.get('errors',result),ensure_ascii=False))
