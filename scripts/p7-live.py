"""Live test only on a private SkydiveForm process created by this script."""
import fcntl
import json
import os
import pty
import re
import secrets
import select
import struct
import subprocess
import termios
import time

ansi = re.compile(r'\x1b\[[0-9;?<>]*[a-zA-Z]|\x1b\][^\x07]*\x07')


def verify(root, folder, args, env, mode):
    package=root/'dist/p6/node_modules/@injaneity/pi-computer-use'
    args=args.copy()
    args[args.index('--tools')+1]+=',act_ui'
    args.extend(['--no-extensions','-e',str(package/'extensions/computer-use.ts'),
                 '-e',str(root/'tests/p7/provider.ts'),'--model','sky-p7/p7check','--thinking','off'])
    paid=mode in ('deepseek','natural')
    if paid:
        # Pi resolves its configured provider. Never copy API keys to the test project.
        env.pop('PI_CODING_AGENT_DIR',None)
    cases=['duplicate','changed','cancel'] if mode=='faults' else ['natural' if mode=='natural' else 'normal']
    for case in cases:
        work=folder/case
        work.mkdir(mode=0o700)
        trial(root,work,args,env.copy(),paid,case)


def trial(root, folder, args, env, paid, case):
    probe=root/'dist/p7/SkydiveForm.app'
    subprocess.run(['codesign','--verify','--strict',str(probe)],check=True)
    marker='P7-'+secrets.token_hex(6)
    group,code=('青组','M-23') if paid else ('蓝组','K-11')
    if case=='natural':
        group,code='绿组','Q-27'
    goal=f'请在「分类」填写「{group}」，等待「代号」出现后填写「{code}」，再点击「预览」，核对「预览完成」'
    wording='帮我把测试表单的分类填成绿组，等代号那一栏出来了填 Q-27，最后点一下预览，看看有没有显示预览完成。' if case=='natural' else goal
    proof=folder/'proof.json'
    events=folder/'native.jsonl'
    output=events.open('xb')
    proc=subprocess.Popen([str(probe/'Contents/MacOS/SkydiveForm'),marker,case],stdout=output)
    master,slave=pty.openpty()
    host=None
    def stats():
        return json.loads(proof.read_text()) if proof.exists() else {}
    def native():
        return [json.loads(line) for line in events.read_text().splitlines()]
    def wait_for(token,timeout=10):
        until=time.monotonic()+timeout
        data=b''
        while time.monotonic()<until:
            if select.select([master],[],[],0.05)[0]:
                data+=os.read(master,65536)
                visible=ansi.sub('',data.decode(errors='replace'))
                if token in visible:
                    return
                if 'P7_FINISHED' in visible:
                    break
            if host.poll() is not None or proc.poll() is not None:
                break
        raise RuntimeError('Pi did not reach '+token)
    started=time.time_ns()
    result={'case':case,'goal':goal,'input':wording,'planner':'deepseek/deepseek-v4-flash' if paid else 'local','passed':False}
    try:
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',50,168,0,0))
        env.update(SKY_PROBE_MARKER=marker, SKY_PROBE_PID=str(proc.pid),SKY_P7_GOAL=goal,
                   SKY_P7_MODEL='deepseek' if paid else 'local',SKY_P7_LANGUAGE=case)
        host=subprocess.Popen(args,cwd=folder,env=env,stdin=slave,stdout=slave,stderr=slave)
        os.close(slave)
        wait_for('p7check')
        deadline=time.monotonic()+8
        while not stats().get('source') and host.poll() is None and time.monotonic()<deadline:
            if select.select([master],[],[],0.1)[0]:
                os.read(master,65536)
        time.sleep(0.35)
        if stats().get('source')!='source_checked' or proc.poll() is not None:
            raise RuntimeError('Pi source check incomplete')
        os.write(master,(wording+'\r').encode())
        wait_for('仅验证本次自建表单',22)
        os.write(master,b'\x1b[B\r')
        for prompt in ['允许本地查找','仅读取所选窗口','允许自建表单规划','只填写本次测试表单并按预览']:
            wait_for(prompt)
            if proc.poll() is not None or (prompt!='允许本地查找' and not stats().get('ownWindow')):
                raise RuntimeError('Refusing an unbound target')
            os.write(master,b'\r')
        if case=='cancel':
            wait_for('已核验 1 项')
            os.write(master,b'\x1b')
            # Pi's terminal renderer can fill the PTY buffer while clearing the
            # interrupted call. Drain it through the late appearance of the field.
            deadline=time.monotonic()+4
            while time.monotonic()<deadline:
                if select.select([master],[],[],0.05)[0]:
                    os.read(master,65536)
                if stats().get('result') and native()[-1]['revealed']:
                    break
        else:
            wait_for('P7_FINISHED',40)
        time.sleep(0.3)
        info=stats()
        rows=native()
        report=info.get('result',{})
        if info.get('outerCalls')!=1 or not info['ownWindow'] or info['images']!=0 or not rows:
            raise RuntimeError('Bad trial scope')
        if case=='natural' and not info.get('parsed'):
            raise RuntimeError('Missing natural language interpretation')
        if case in ('normal','natural'):
            if not (report.get('state')=='verified' and report['verified']==4 and report['writes']==3 and
                    report['unknown']==0 and report['epoch']>=2 and report['simulated'] is False and
                    [r['event'] for r in rows]==['ready','group','reveal','code','click'] and
                    not rows[0]['revealed'] and rows[-1]['clicks']==1 and rows[-1]['receipt']=='预览完成' and
                    rows[-1]['first']==group and rows[-1]['second']==code and
                    [v['present'] for v in info['views']][:2]==[[True,False,False,False],[True]*4] and
                    [d['delivery'] for d in info['delivery']]==['ax']*3 and
                    info['sent'][0]['epoch']==1 and all(s['epoch']>=2 for s in info['sent'][1:])):
                raise RuntimeError('Missing proof of completed task')
        else:
            if not (len(info['sent'])==1 and (case!='cancel' or info.get('atCancel')==1) and
                    rows[-1]['revealed'] and rows[-1]['clicks']==0 and not rows[-1]['second'] and
                    rows[1]['first']==group and report.get('reason') in
                    {'duplicate':['ambiguous'],'changed':['prior_changed'],'cancel':['cancelled']}[case]):
                raise RuntimeError('Missing proof of safe stop')
        os.write(master,b'/quit\r')
        until=time.monotonic()+4
        while time.monotonic()<until and host.poll() is None:
            if select.select([master],[],[],0.1)[0] and not os.read(master,65536):
                break
        if host.wait(timeout=4)!=0:
            raise RuntimeError('Pi shutdown failed')
        result['passed']=True
    finally:
        for child in [proc,host]:
            if child and child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
        os.close(master)
        output.close()
        result.update(trace=stats(),native=native())
        out=root/'dist/p7'/f'trial-{started}.json'
        out.write_text(json.dumps(result,indent=2,ensure_ascii=False)+'\n')
        print(out.name,json.dumps(result,ensure_ascii=False),flush=True)
