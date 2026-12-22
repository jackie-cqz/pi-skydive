"""Live Pi, signed helper and synthetic AppKit sample. Sends only generated UI text to the named test model."""
import os,sys,subprocess,pty,time,tempfile,fcntl,struct,termios,select,secrets,json,re
from pathlib import Path
root=Path(__file__).resolve().parents[1]
app=root/'dist/p7/SkydiveForm.app'
request='请在已经打开的 SkydiveForm 离线模拟收件箱里把分类填成蓝组，等界面显示本轮代号后，把看到的完整代号填写到代号输入框，再按一次发送。请读回界面告诉我结果。这里只做本地模拟。'
reopen=sys.argv[1:]==['--reopen']
if reopen:request='打开 SkydiveForm，在分类输入框填入蓝组，核对后停止，不提交。'
guided=sys.argv[1:]==['--visual-plan','--paid-deepseek']
visual=guided or sys.argv[1:]==['--visual']
if visual:request='请在已经打开的 SkydiveForm 的 Filter 输入框输入 52727，在弹出的列表里点击名称正好是 PINE 的那项，告诉我最后选中了什么。'
if guided:request='请在已经打开的 SkydiveForm 窗口用视觉识别点击「Filter」，输入「52727」，然后在浮窗中点击「PINE」，核对选中结果后停止。'
pair=sys.argv[1:]==['--pair']
if pair:request='SkydiveForm 开了两个窗口。请从标题含「资料窗」的窗口读出资料编号，把完整编号填进「接收窗」的分类框，读回核对后停止，不改资料窗，不提交。'
def run():
    subprocess.run(['codesign','--verify','--strict',app],check=True)
    with tempfile.TemporaryDirectory(prefix='sky-flow-',dir='/private/tmp') as tmp:
        base=Path(tmp)
        log=base/'events'
        master,slave=pty.openpty()
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',62,192,0,0))
        env={k:os.environ[k] for k in ['PATH','HOME']}
        env.update(PI_SKYDIVE_MODE='planned',TMPDIR=tmp,TERM='xterm-256color')
        cmd=['pi','--no-session','--no-mcp','--no-context-files','--no-skills','--no-themes',
             '--no-prompt-templates','--tui-mode','regular','-e',str(root/'tests/flow-audit.ts'),
             '--model','deepseek/deepseek-v4-flash','--thinking','off']
        if reopen:env['SKY_AUDIT_REOPEN']='1'
        if visual:env['SKY_AUDIT_VISUAL']='1'
        if guided:
            env.update(PI_SKYDIVE_PLAN='auto',PI_SKYDIVE_VISUAL_PLAN='ocr',SKY_AUDIT_GUIDED='1')
            cmd.insert(1,'--no-builtin-tools')
        host=source=None
        with log.open('xb') as stream:
            fixture=subprocess.Popen([str(app/'Contents/MacOS/SkydiveForm'),('接收窗 ' if pair else '')+'P7-'+secrets.token_hex(6),'destination' if pair else 'visual' if visual else 'reopen' if reopen else 'flow'],stdout=stream)
        try:
            if pair:
                with (base/'source').open('xb') as stream:
                    source=subprocess.Popen([str(app/'Contents/MacOS/SkydiveForm'),'资料窗 P7-'+secrets.token_hex(6),'source'],stdout=stream)
            host=subprocess.Popen(cmd,cwd=base,env=env,stdin=slave,stdout=slave,stderr=subprocess.DEVNULL)
            os.close(slave)
            until=time.monotonic()+150
            started=False
            reload_sent=False
            data=b''
            count=0
            while time.monotonic()<until and host.poll() is None and fixture.poll() is None:
                if select.select([master],[],[],.1)[0]:
                    data+=os.read(master,65536)
                if not started and b'deepseek-v4-flash' in data:
                    if not reload_sent:
                        time.sleep(1.7)
                        os.write(master,b'/reload\r')
                        reload_sent=True
                        continue
                    try:status=json.loads((base/'flow-check.json').read_text())
                    except (FileNotFoundError,json.JSONDecodeError):continue
                    if not status['reloaded']:continue
                    assert status['model']
                    time.sleep(.7)
                    helper=root/'native/.build/system/SkydiveApps'
                    query=dict(operation='find',query='local.pi.skydive.form')
                    rows=json.loads(subprocess.check_output([helper],input=json.dumps(query)+'\n',text=True,timeout=12))
                    assert {r['pid'] for r in rows}=={x.pid for x in [fixture,source] if x}
                    assert all(r['path']==str(app) for r in rows)
                    started=True
                    os.write(master,(request+'\r').encode())
                if not started:continue
                try:report=json.loads((base/'flow-check.json').read_text())
                except json.JSONDecodeError:continue
                if report['prompts'] or not all(c['ok'] for c in report['calls']):
                    if guided:print('Receiver events', [json.loads(row)['event'] for row in log.read_text().splitlines()])
                    raise RuntimeError(str(report))
                if len(report['results'])!=count:
                    count=len(report['results'])
                    print(report['calls'][-1],report['results'][-1],flush=True)
                if report['done']:break
            else:raise RuntimeError('timeout or process ended')
            time.sleep(.3)
            last=json.loads(log.read_text().splitlines()[-1])
            assert report['reloaded']
            assert not any(r['payload'] for r in report['results'])
            if reopen:
                states=[json.loads(line) for line in log.read_text().splitlines()]
                events=[row['event'] for row in states]
                assert events.count('reopened')==1 and events.index('invisible')<events.index('reopened'),events
                assert last['first']=='蓝组' and not last['clicks'] and not last['second']
                assert sum(bool(r.get('reopened')) for r in report['results'])==1
                assert any(r.get('state')=='verified' and r.get('delivery')=='ax' for r in report['results'])
                report.update(model='deepseek/deepseek-v4-flash',request=request,receiverVerified=True,events=events)
                (root/'dist/acceptance/flow-reopen.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
                print('PASS reopened hidden main window in existing process, single verified fill')
                return
            if visual:
                states=[json.loads(line) for line in log.read_text().splitlines()]
                print([r['event'] for r in states],flush=True)
                if guided:
                    assert [c['action'] for c in report['calls'] if c['op']=='act']==['navigate']*3
                    assert sum(r.get('modelRequests') or 0 for r in report['results'])>=1
                    assert report['results'][-1]['state']=='verified'
                assert last['value']=='52727' and last['selected']=='PINE' and last['clicks']==1,report
                assert sum(x.get('visualInput',False) for x in report['results'])==1
                assert sum(x.get('popupClick',False) for x in report['results'])==1
                assert [r['value'] for r in states if r['event']=='key']==['5','52','527','5272','52727']
                report.update(model='deepseek/deepseek-v4-flash',request=request,receiverVerified=True,clicks=1)
                (root/'dist/acceptance').mkdir(parents=True,exist_ok=True)
                (root/'dist/acceptance/flow-visual.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
                print('PASS visual focus, single input, exact independent popup selection')
                return
            if pair:
                rows=[json.loads(line) for line in (base/'source').read_text().splitlines()]
                assert rows[0]['challenge'] not in request and last['first']==rows[0]['challenge'],str(report)
                assert not any(r['first'] or r['second'] or r['clicks'] for r in rows)
                assert not last['clicks'] and not last['second']
                assert sum(r.get('attempts',0) for r in report['results'])==1
                report.update(model='deepseek/deepseek-v4-flash',request=request,randomValueMatched=True,sourceUnchanged=True,clicks=0)
                (root/'dist/acceptance/flow-pair.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
                print('PASS two windows, source unchanged, one verified write')
                return
            assert last['challenge'] not in request
            assert last['first']=='蓝组' and last['second']==last['challenge'] and last['clicks']==1 and last['receipt']=='本地模拟已发送',str(report)
            assert sum(r.get('attempts',0) for r in report['results'])==3
            assert sum(bool(r.get('rebound')) for r in report['results'])>=2,report
            assert len({r['build'] for r in report['results']})==1
            visible=re.sub(r'\x1b\[[0-9;?]*[a-zA-Z]','',data.decode(errors='replace'))
            assert '本地模拟已发送' in visible,'model did not report the receipt'
            report.update(model='deepseek/deepseek-v4-flash',request=request,randomValueMatched=True,receiptRead=True,clicks=last['clicks'])
            (root/'dist/acceptance/flow.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
            print('PASS randomly revealed value, one local send and model receipt')
        finally:
            for proc in [host,fixture,source]:
                if proc and proc.poll() is None:
                    proc.terminate()
                    try:proc.wait(timeout=4)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait()
            os.close(master)
if __name__=='__main__':run()
