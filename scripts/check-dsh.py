"""Check the baseline's actual status without loading a user profile or calling a model."""
import json, subprocess, tempfile, os
from pathlib import Path
root=Path(__file__).resolve().parents[1]
versions={'dsh-skydive':'1788bc95076e26d1310ba52003e9cdcbcddc8fcd',
          'deepseek-harness':'d87fa15ef2c744cab21b4684eb7bd3d882c36a39'}
for repo,rev in versions.items():
    def git(*args):return subprocess.check_output(['git','-C',root.parent/repo,*args],text=True).strip()
    if git('rev-parse','HEAD')!=rev or git('status','--porcelain'):
        raise RuntimeError('baseline changed')
with tempfile.TemporaryDirectory(dir='/private/tmp',prefix='sky-dsh-') as tmp:
    work=Path(tmp)
    (work/'empty').mkdir()
    env=dict(os.environ,DSH_HOME=str(work/'home'),DSH_PERMISSION_MODE='read-only',npm_config_offline='true',npm_config_ignore_scripts='true')
    for k in list(env):
        if 'KEY' in k or 'TOKEN' in k or 'CREDENTIAL' in k:del env[k]
    def dsh(*args):
        p=subprocess.run(['dsh',*args],cwd=work/'empty',env=env,capture_output=True,text=True,timeout=50)
        if p.returncode:
            raise RuntimeError((p.stdout[-550:]+' '+p.stderr[-750:]))
        return p.stdout
    dsh('plugin','--profile','headless','add',root.parent/'dsh-skydive')
    native=root.parent/'deepseek-harness/packages/computer-use/cua-macos/native/bin/darwin-arm64'
    build=json.loads((native/'current.json').read_text())['bundle']
    if len(build)!=64 or not all(c in '0123456789abcdef' for c in build):raise ValueError('bad DSH build')
    app=native/build/'DSH Computer Use.app'
    subprocess.run(['codesign','--verify','--strict',app],check=True)
    exe=app/'Contents/MacOS/dsh-cua-native'
    patch=work/'qa.yml'
    patch.write_text("""- id: headless-runner
  disabled: true
- insert:
    - id: computer-use
      name: '@deepseek-ai/dsh-computer-use'
    - id: cua-macos
      name: '@deepseek-ai/dsh-cua-macos'
      config:
        agentPreset: false
        recentActivityWindowMs: 'off'
        helperPath: """+json.dumps(str(exe))+"""
    - id: skydive-readiness
      name: """+json.dumps(str(root/'bench/v2/acceptance/dsh-status.mjs'))+'\n')
    output=dsh('headless','--patch',patch,'Local status only')
    entry=next(line.split('READY ',1)[1] for line in output.splitlines() if 'READY {' in line)
    result=dict(versions=versions,build=build,op='status',modelCalls=0,**json.loads(entry))
    (root/'dist/acceptance/dsh-status.json').write_text(json.dumps(result,indent=2)+'\n')
    print(result)
