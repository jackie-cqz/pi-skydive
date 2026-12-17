"""Probe actual Pi storage with synthetic tool results. Never touch the user's profile."""
from pathlib import Path
import json, os, secrets, subprocess, tempfile
root=Path(__file__).resolve().parents[1]

def session(path,persist,mode,redact):
    markers={'SKY_ARG':'Test-'+secrets.token_hex(16),'SKY_RESULT':'Test-'+secrets.token_hex(16)}
    env={k:os.environ[k] for k in ('PATH','LANG','USER') if k in os.environ}
    env.update(markers,SKY_REDACT='yes' if redact else 'no',PI_CODING_AGENT_DIR=str(path/'pi'),PI_OFFLINE='1',HOME=str(path),TMPDIR=str(path))
    cli=['pi','--no-extensions','--no-builtin-tools','--no-context-files','--no-themes','--no-mcp',
         '--no-prompt-templates','--no-skills','--tools','audit_probe,act_ui',
         '-e',str(root/'tests/v2/retention.ts'),'--model','local-audit/audit','--mode',mode,'-p','audit']
    if not persist:cli.insert(1,'--no-session')
    proc=subprocess.run(cli,cwd=path,env=env,capture_output=True,timeout=30)
    if proc.returncode or not (path/'audit.json').is_file():raise RuntimeError('Pi retention probe failed to complete')
    report=json.loads((path/'audit.json').read_text())
    files=[p for p in path.rglob('*') if not p.is_symlink() and p.is_file()]
    def hits(data):
        return {key:marker.encode() in data for key,marker in zip(('argument','result'),markers.values())}
    report.update(redact=redact,persistence=persist,mode=mode,stdout=hits(proc.stdout),stderr=hits(proc.stderr),
                  sessionFiles=sum(p.suffix=='.jsonl' for p in files),
                  disk={k:sum(hits(p.read_bytes())[k] for p in files) for k in ('argument','result')})
    return report
def verify(report):
    protected=report['redact']
    present={'argument':True,'result':False}
    empty={'argument':False,'result':False}
    expected=empty if protected else present
    if not (report['context']==report['branch']==expected and
            report['received'] and report['modelCalls']==2 and report['runs']==1 and
            report['aliasRuns']==0 and report['alias']=='unavailable' and
            report['direct']==report['replay']=='gate' and report['active']==['act_ui','audit_probe'] and
            report['sessionFiles']==int(report['persistence']) and
            report['disk']=={'argument':int(report['persistence'] and not protected),'result':0} and
            report['stderr']==empty and
            report['stdout']=={key:report['mode']=='json' for key in empty}):
        raise RuntimeError('Pi nested-call storage behavior changed')

if __name__=='__main__':
    evidence=[]
    for redact in (False,True):
        for mode,persist in [('text',False),('text',True),('json',False)]:
            with tempfile.TemporaryDirectory(prefix='sky-pi-audit-',dir='/tmp') as tmp:
                trial=session(Path(tmp),persist,mode,redact)
                verify(trial)
                evidence.append(trial)
    with tempfile.TemporaryDirectory(prefix='sky-cache-',dir='/tmp') as tmp:
        cache=json.loads(subprocess.check_output(['node','--experimental-strip-types',root/'scripts/check-output-cache.mjs'],
                          cwd=tmp,env=dict(os.environ,TMPDIR=tmp),timeout=20))
    print(json.dumps(dict(pi=subprocess.check_output(['pi','--version'],text=True).strip(),
                          provider='local',desktop=False,trials=evidence,cache=cache),indent=2))
