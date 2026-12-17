"""Exercise only the installed Pi entry, without a probe or global helper tools."""
import os, re, fcntl, pty, tempfile, struct, termios, subprocess, time, json, select, secrets, sys
from pathlib import Path
root=Path(__file__).resolve().parent.parent
app=root/'dist/p7/SkydiveForm.app'
subprocess.run(['codesign','--verify','--strict',app],check=True)
ansi=re.compile(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*\x07|.)')
def trial(mode):
    marker='P7-'+secrets.token_hex(6)
    case=mode if mode in ('duplicate','changed') else 'normal'
    with tempfile.TemporaryDirectory(prefix='sky-check-daily-',dir='/private/tmp') as tmp:
        base=Path(tmp)
        master,slave=pty.openpty()
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',62,192,0,0))
        env={k:os.environ[k] for k in ['PATH','HOME']}
        env.update(TMPDIR=tmp,TERM='xterm-256color',PI_OFFLINE='1')
        cmd=['pi','--no-session','--no-mcp','--no-context-files','--no-skills','--no-builtin-tools',
             '--no-themes','--no-prompt-templates','--tui-mode','regular','-e',str(root/'tests/daily-provider.ts'),
             '--tools','dive_task','--model','daily-check/dailycheck']
        log=base/'events.jsonl'
        with log.open('xb') as stream:
            fixture=subprocess.Popen([str(app/'Contents/MacOS/SkydiveForm'),marker,case],stdout=stream)
        host=None
        def wait(token,timeout=14,alternate=None):
            data=b''
            until=time.monotonic()+timeout
            while time.monotonic()<until:
                if select.select([master],[],[],.1)[0]:
                    data+=os.read(master,65536)
                    visible=ansi.sub('',data.decode(errors='replace'))
                    if token in visible or (alternate and alternate in visible):return visible
                    if 'UNEXPECTED_MODEL' in visible:raise RuntimeError('unhandled_input')
                    if '已暂停' in visible or '未核验写入' in visible:break
            codes=re.findall(r'\b[a-z_]{3,36}_[a-z_]{2,36}\b',ansi.sub('',data.decode(errors='replace')))
            raise RuntimeError('Missing '+token.replace(marker,'marker')+' '+str(codes[-4:]))
        def keys(data='\r'):
            if fixture.poll()!=None:raise RuntimeError('fixture closed')
            os.write(master,data.encode())
        try:
            host=subprocess.Popen(cmd,cwd=base,env=env,stdin=slave,stdout=slave,stderr=subprocess.DEVNULL)
            os.close(slave)
            wait('dailycheck')
            time.sleep(.55)
            reg=json.loads((base/'registry.json').read_text())
            assert reg=={'entry':1,'exposed':0}
            keys('/dive-doctor v2\r')
            wait('已核对 0.5.1')
            if mode=='launch':
                canvas=root/'dist/acceptance/SkydiveCanvas.app'
                subprocess.run(['codesign','--verify','--strict',canvas],check=True)
                keys('打开「local.pi.skydive.canvas」\r')
                wait('查找应用并逐项确认')
                keys('\x1b[B\r')
                wait('仅在本机查找应用')
                keys()
                screen=wait('允许本次启动')
                if str(canvas) not in screen or 'local.pi.skydive.canvas' not in screen:
                    raise RuntimeError('not our signed canvas')
                keys()
                screen=wait('允许本次切到前台',alternate='已核验应用在前台')
                if '已核验应用在前台' not in screen:
                    if str(canvas) not in screen:raise RuntimeError('unconfirmed app')
                    keys()
                    wait('已核验应用在前台')
                return dict(mode=mode,registry=reg,passed=True)
            before=set(Path('/private/tmp').glob('sky-daily-*'))
            request='在「SkydiveForm」中，在「分类」填写「蓝组」，等待「代号」出现后填写「K-11」，再点击「预览」，核对「预览完成」'
            if mode=='tool':request='DIVE_QA_TASK'
            if mode=='vision':request='/dive 识图 SkydiveForm'
            if mode=='read':request='/dive 观察 SkydiveForm'
            keys(request+'\r')
            wait('只预览')
            keys('\x1b[B\r')
            wait('允许本地查找')
            keys()
            selection=wait(marker)
            time.sleep(.15)
            while select.select([master],[],[],.02)[0]:selection+=ansi.sub('',os.read(master,65536).decode(errors='replace'))
            if '1. SkydiveForm · SkydiveForm '+marker+' · '+str(fixture.pid)+'/' not in selection:
                raise RuntimeError('refusing unmatched first window')
            if mode=='disconnect':
                created=set(Path('/private/tmp').glob('sky-daily-*'))-before
                assert len(created)==1
                host.kill()
                host.wait(timeout=4)
                for i in range(70):
                    if not any(x.exists() for x in created):break
                    time.sleep(.1)
                time.sleep(.5)
                assert not any(x.exists() for x in created),'orphan worker'
                return dict(mode=mode,registry=reg,passed=True)
            keys()
            if mode=='vision':
                screen=wait('仅在本机截图并识别文字')
                if marker not in screen or str(fixture.pid)+'/' not in screen:raise RuntimeError('bad OCR target')
                keys()
                result=wait('本机识别区域',48)
                assert re.search('本机识别区域 [1-9]',result)
            elif mode=='read':wait('已读取选定窗口')
            else:
                screen=wait('仅允许在所选窗口')
                if marker not in screen or str(fixture.pid)+'/' not in screen:raise RuntimeError('target not shown')
                keys('\x1b' if mode=='deny' else '\r')
                if mode=='tool':
                    wait('DAILY_TOOL_DONE')
                    r=json.loads((base/'result.json').read_text())
                    assert not r['leaked'] and r['status']['state']=='verified' and r['status']['unknown']==0
                else:
                    wait({'deny':'已取消','duplicate':'ambiguous','changed':'prior_changed'}.get(mode,'界面已核验'))
            time.sleep(.35)
            events=[json.loads(s) for s in log.read_text().splitlines()]
            last=events[-1]
            if mode in ('read','deny','vision'):assert not last['first'] and not last['second'] and not last['clicks']
            elif mode in ('changed','duplicate'):assert not last['second'] and not last['clicks']
            else:assert last['first']=='蓝组' and last['second']=='K-11' and last['clicks']==1 and last['receipt']=='预览完成'
            return dict(mode=mode,registry=reg,clicks=last['clicks'],passed=True)
        finally:
            for proc in [host,fixture]:
                if proc and proc.poll() is None:
                    proc.terminate()
                    try:proc.wait(timeout=3)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait()
            os.close(master)
modes=['read','deny','natural','tool','duplicate','changed','disconnect','launch','vision']
results=[]
for mode in sys.argv[1:] or modes:
    if mode not in modes:raise ValueError('unknown test')
    results.append(trial(mode))
    print(results[-1],flush=True)
if [r['mode'] for r in results]==modes:
    folder=root/'dist/acceptance'
    folder.mkdir(parents=True,exist_ok=True)
    (folder/'daily.json').write_text(json.dumps(dict(version='0.2.0',pi='1.4.0',backend='0.5.1',provider='offline',results=results),indent=2)+'\n')
