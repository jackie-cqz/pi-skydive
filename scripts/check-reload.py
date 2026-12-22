"""Real Pi PTY, offline provider. Optional --window mode reads only the synthetic AppKit form."""
import sys, secrets, os, tempfile, subprocess, fcntl, termios, struct, pty, time, select, json, shutil
from pathlib import Path
root=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix='sky-reload-',dir='/tmp') as tmp:
 base=Path(tmp)
 package=base/'package'
 ext=package/'extensions/pi-dive.ts'
 core=package/'core/flow.mjs'
 log=base/'checks.jsonl'
 old=root/'dist/v2/pi-skydive-0.6.1.tgz'
 title=None
 def stage():
  for name in ['extensions','core','drivers','bench','fixtures']:
   shutil.copytree(root/name,package/name,dirs_exist_ok=True)
  shutil.copyfile(root/'package.json',package/'package.json')
 def change(marker):
  core.write_text((root/'core/flow.mjs').read_text().replace("'stale_frame'",repr(marker)))
 def launch(accelerated=False):
  master,slave=pty.openpty()
  fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',45,180,0,0))
  env=dict(PATH=os.environ['PATH'], HOME=tmp, TMPDIR=tmp, PI_CODING_AGENT_DIR=str(base/'pi'),PI_OFFLINE='1', TERM='xterm-256color')
  env.update(PI_SKYDIVE_MODE="planned")
  if not accelerated:env.update(PI_SKYDIVE_REUSE='off',PI_SKYDIVE_PLAN='step')
  if title:
   env.update(HOME=os.environ['HOME'],SKY_TEST_FORM=title)
  app=subprocess.Popen(['pi','--no-session','--no-mcp','--no-extensions','--no-skills','--no-context-files','--no-approve','--no-prompt-templates','--no-themes','--no-builtin-tools','--tui-mode','regular','-e',str(ext),'-e',str(root/'tests/reload-provider.ts'),'--model','daily-check/dailycheck'],env=env,stdin=slave,stdout=slave,stderr=slave,cwd=tmp)
  os.close(slave)
  return app,master
 def rows():
  return [json.loads(x) for x in log.read_text().splitlines()] if log.exists() else []
 def pump(seconds):
  end=time.monotonic()+seconds
  while time.monotonic()<end:
   if select.select([fd],[],[],.05)[0]:output.extend(os.read(fd,65536))
 def wait(key,n):
  for _ in range(450 if title else 100):
   pump(.10)
   batch=rows()[n:]
   if batch and key in batch[-1]:
    pump(1.5 if key=='ready' else .25)
    if key=='ready':assert batch[-1][key]==1
    return batch
  raise RuntimeError((rows(),output[-700:]))
 def send(line):
  n=len(rows())
  os.write(fd,(line+'\r').encode())
  batch=wait('ready' if line=='/reload' else 'done',n)
  results=[x['result'] for x in batch if 'result' in x]
  print(line,results,flush=True)
  return results
 def stop():
  proc.terminate()
  try:proc.wait(timeout=2)
  except subprocess.TimeoutExpired:proc.kill();proc.wait()
  os.close(fd)
 if sys.argv[1:]==['--window']:
  output=bytearray()
  ext=root/'extensions/pi-dive.ts'
  form=root/'dist/p7/SkydiveForm.app'
  subprocess.run(['codesign','--verify','--strict',form],check=True)
  marker='P7-'+secrets.token_hex(8)
  title='SkydiveForm '+marker
  events=base/'events'
  with events.open('xb') as stream:
   sample=subprocess.Popen([str(form/'Contents/MacOS/SkydiveForm'),marker,'normal'],stdout=stream)
  try:
   proc,fd=launch()
   try:
    wait('ready',0)
    send('/reload')
    result=send('window')
    assert [r['state'] for r in result]==['observed','paused']*3
    assert all(r['reason']=='need_focused_editor' for r in result[1::2])
    assert all(r['attempts']==0 for r in result) and result[-1]['halt']=='no_progress'
    assert send('new')[0]['state']=='observed'
    assert sample.poll() is None
    assert [json.loads(line)['event'] for line in events.read_text().splitlines()]==['ready']
    print('PASS real window, three rejected actions, zero dispatched, next request reads')
   finally:stop()
  finally:
   sample.terminate()
   sample.wait(timeout=4)
  sys.exit(0)
 if old.exists():
  subprocess.run(['tar','-xzf',str(old),'-C',tmp],check=True)
 else:stage()
 output=bytearray()
 proc,fd=launch()
 try:
  wait('ready',0)
  assert send('start')[0]['reason']=='stale_frame'
  stage()
  change('generation_A')
  send('/reload')
  a=send('probe')[0]
  assert a['reason']=='generation_A'
  change('generation_B')
  assert send('drift')[0]['reason']=='reload_required'
  send('/reload')
  b=send('loop')
  assert len(b)==3 and all(x['attempts']==0 and x['reason']=='generation_B' for x in b)
  assert b[-1]['halt']=='no_progress' and a['build']!=b[-1]['build']
  assert send('next')[0].get('halt') is None
 finally:stop()
 n=len(rows())
 proc,fd=launch()
 try:
  ready=wait('ready',n)[-1]
  assert not ready['run'] and not ready['general']
  assert send('cold')[0]==b[0]
 finally:stop()
 print('PASS reload, drift block, retry termination, reset, cold start')
 n=len(rows())
 proc,fd=launch(True)
 try:
  ready=wait('ready',n)[-1]
  assert ready['run'] and ready['general']
  assert send('general')[0]['reason']=='stale_frame'
  assert send('accelerated')[0]['reason']=='generation_B'
  change('generation_C')
  assert send('accelerated')[0]['reason']=='reload_required'
  send('/reload')
  assert send('accelerated')[0]['reason']=='generation_C'
  general=send('general')[0]
  assert general['reason']=='stale_frame' and general['attempts']==0
 finally:stop()
 print('PASS isolated V3 run + execute schemas, invalid ticket, reload, rollback default')

