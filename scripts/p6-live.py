"""One isolated, read-only, cross-process Pi verification on our own AppKit fixture."""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import secrets
import select
import struct
import subprocess
import termios
import time

ansi = re.compile(r'\x1b\[[0-9;?<>]*[a-zA-Z]|\x1b\][^\x07]*\x07')


def verify(root, folder, args, env):
    p6 = root/'dist/p6'
    probe = p6/'SkydiveProbe.app'
    subprocess.run(['codesign','--verify','--strict',str(probe)],check=True)
    marker='P6-'+secrets.token_hex(6)
    proc=subprocess.Popen([str(probe/'Contents/MacOS/SkydiveProbe'),marker])
    master,slave=pty.openpty()
    host=None
    proof=folder/'proof.json'

    def stats():
        return json.loads(proof.read_text()) if proof.exists() else {}

    def wait_for(token):
        until=time.monotonic()+10
        data=b''
        while time.monotonic()<until:
            if select.select([master],[],[],0.15)[0]:
                data+=os.read(master,65536)
                visible=ansi.sub('',data.decode(errors='replace'))
                if token in visible:
                    return
                if 'P6_FINISHED' in visible:
                    break
            if host.poll() is not None:
                break
        raise RuntimeError('Pi did not reach '+token+' '+ansi.sub('',data.decode(errors='replace'))[-390:])

    try:
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',45,160,0,0))
        env.update(SKY_PROBE_MARKER=marker, SKY_PROBE_PID=str(proc.pid))
        host=subprocess.Popen([*args,'--no-approve','-e',str(root/'tests/p6/provider.ts'),
                      '--model','sky-proof/p6check'],cwd=folder,env=env,stdin=slave,stdout=slave,stderr=slave)
        os.close(slave)
        wait_for('p6check')
        time.sleep(0.65)
        if stats().get('source',{}).get('status')!='source_checked':
            raise RuntimeError('Pi source check incomplete')
        os.write(master,'只读核对自建测试窗口\r'.encode())
        wait_for('选择窗口 · 只读')
        os.write(master,b'\x1b[B\r')
        wait_for('允许本地查找')
        os.write(master,b'\r')
        wait_for('仅读取所选窗口')
        if proc.poll() is not None or not stats().get('ownWindow'):
            raise RuntimeError('Refusing any window other than current test fixture')
        os.write(master,b'\r')
        wait_for('P6_FINISHED')
        info=stats()
        if not (info['status'].get('state')=='verified' and info['status']['verified']==1 and
                info['status']['writes']==0 and info['images']==0 and info['markerSeen']==info['frames']>=3 and
                info['calls']==['dive_task','find_roots']+['observe_ui']*info['frames']):
            raise RuntimeError('Missing proof of end-to-end observation')
        os.write(master,b'/quit\r')
        until=time.monotonic()+4
        while time.monotonic()<until and host.poll() is None:
            if select.select([master],[],[],0.1)[0] and not os.read(master,65536):
                break
        if host.wait(timeout=4)!=0:
            raise RuntimeError('Pi shutdown failed')
    finally:
        print(json.dumps(stats(),ensure_ascii=False),flush=True)
        for child in [proc,host]:
            if child and child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
        os.close(master)
