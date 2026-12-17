"""Launch one isolated Pi test using the installed P6 identity and a private socket."""
import json
import secrets
from pathlib import Path
import runpy
import subprocess
import sys
import time

root=Path(__file__).resolve().parent.parent
p6=runpy.run_path(str(root/'scripts/check-p6.py'))
def verify(folder, args, env, scenario):
    package=root/'dist/p6/node_modules/@injaneity/pi-computer-use'
    args=args.copy()
    args[args.index('--tools')+1]='skydive_verify,find_roots,observe_ui,act_ui'
    if scenario in ('vision','canvas','pointer','lifecycle','editing'):
        env['SKY_CANVAS_PERMISSION']='drive' if scenario in ('canvas','pointer') else 'local'
        env['PI_COMPUTER_USE_HEADLESS']='false' if scenario in ('canvas','pointer') else 'true'
    if scenario=='retention':
        args[args.index('--tools')+1]+=',search_ui,expand_ui,inspect_ui,read_text,wait_for'
        env['SKY_CANARY']='Canary-'+secrets.token_hex(10)
        env['TMPDIR']=str(folder)
        agent=folder/'pi'
        agent.mkdir(mode=0o700)
        env['PI_CODING_AGENT_DIR']=str(agent)
    args.extend(['--no-extensions','-e',str(package/'extensions/computer-use.ts'),'-e',
                 str(root/'bench/v2/acceptance/host.ts'),'--model','sky-check/verify','--mode','text','-p','verify'])
    for key in list(env):
        if key.startswith('PI_COMPUTER_USE_CDP'): del env[key]
    env.update(SKY_VERIFY=scenario,PI_COMPUTER_USE_BROWSER_USE='true' if scenario in ('web','bookmark') else 'false',PI_COMPUTER_USE_MANAGED_BROWSER='off')
    dest=root/'dist/acceptance'
    dest.mkdir(mode=0o700,parents=True,exist_ok=True)
    proof=folder/'result.json'
    res=subprocess.run(args,cwd=folder,env=env,capture_output=True,timeout=160)
    if not proof.exists():
        if scenario!='retention':print(res.stderr.decode(errors='replace')[-600:])
        raise RuntimeError('Pi did not write a trial result')
    data=json.loads(proof.read_text())
    if scenario=='retention':
        needle=env['SKY_CANARY'].encode()
        files=[p for p in folder.rglob('*') if p.is_file() and not p.is_symlink()]
        audit={'stdout':needle in res.stdout,'stderr':needle in res.stderr,
               'files':len(files),'matches':sum(needle in p.read_bytes() for p in files),
               'images':sum(p.suffix.lower() in ('.jpg','.jpeg','.png','.heic') for p in files)}
        data['audit']=audit
        if audit['stdout'] or audit['stderr'] or audit['matches'] or audit['images']:data['passed']=False
    out=dest/(scenario+'-'+str(time.time_ns())+'.json')
    out.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print(out.name,json.dumps(data,ensure_ascii=False)[:1000],flush=True)
    if res.returncode!=0 or not data.get('passed'): raise SystemExit(1)

if __name__=='__main__':
    mode=sys.argv[1]
    if mode in {'vision','canvas','pointer','editing'} and sys.argv[2:]!=['--allow-self-'+mode]:
        raise SystemExit('explicit permission required for this fixture')
    if mode not in {'editing','panel','pointer','lifecycle','canvas','vision','web','finder','bookmark','document','sheet','reconcile','stops','privacy','background','retention','voice'}:
        raise ValueError('Unknown trial')
    ready=subprocess.run(['node','--input-type=module','-e',"import {assertConsole} from './bench/v2/acceptance/session.mjs';assertConsole()"],cwd=root,capture_output=True)
    if ready.returncode:raise SystemExit('console_unavailable: no desktop action attempted')
    p6['run']('acceptance',lambda folder,args,env:verify(folder,args,env,mode))
