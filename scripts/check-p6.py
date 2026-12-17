"""Use a fresh private helper session to avoid stale macOS permission answers."""
from pathlib import Path
import hashlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

root = Path(__file__).resolve().parent.parent
app = Path.home() / 'Applications/Pi Skydive/pi-computer-use.app'
bridge = app / 'Contents/MacOS/bridge'


def command(path, name, timeout=12):
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
        client.settimeout(timeout)
        client.connect(str(path))
        client.sendall((json.dumps(dict(id='p6-check', cmd=name))+'\n').encode())
        reply = json.loads(client.makefile('rb').readline(16384))
        if reply.get('ok') is not True:
            raise RuntimeError('Helper rejected '+name)
        return reply['result']


def isolated_pi(path):
    p6 = root/'dist/p6'
    package = p6/'node_modules/@injaneity/pi-computer-use'
    subprocess.run(['node','scripts/audit-v2.mjs',str(package)],cwd=root,check=True)
    configured = json.loads((p6/'pi/settings.json').read_text())['packages']
    if [(p6/'pi'/entry).resolve() for entry in configured] != [package.resolve(),root]:
        raise RuntimeError('Unexpected packages in isolated Pi profile')
    env = dict(os.environ,TMPDIR=str(path.parent),PI_CODING_AGENT_DIR=str(p6/'pi'),PI_OFFLINE='1',TERM='xterm-256color',
               PI_SKYDIVE_V2='observe', PI_COMPUTER_USE_HELPER_APP_PATH=str(app), PI_CU_SOCKET_PATH=str(path),
               PI_COMPUTER_USE_BROWSER_USE='false',PI_COMPUTER_USE_HEADLESS='true',PI_COMPUTER_USE_CURSOR_OVERLAY='false')
    args = ['pi','--no-session','--no-mcp','--no-context-files','--no-skills','--no-builtin-tools',
            '--tools','dive_task,find_roots,observe_ui','--no-themes','--no-prompt-templates','--tui-mode','regular']
    return args, env


def run(mode, acceptance=None):
    trials=('form','faults','deepseek','natural')
    if not (mode=='acceptance' and acceptance) and mode not in ('diagnostics', 'permissions', 'register', 'live', 'observe', *trials):
        raise ValueError('Expected diagnostics, permissions, register, live, observe, form, faults, deepseek or natural')
    expected = (root/'dist/p6/bridge.sha256').read_text().strip()
    if hashlib.sha256(bridge.read_bytes()).hexdigest() != expected:
        raise RuntimeError('Unexpected helper binary')
    subprocess.run(['codesign','--verify','--strict',str(app)],check=True)
    with tempfile.TemporaryDirectory(dir='/tmp',prefix='sky-p6-') as tmp:
        path = Path(tmp)/'bridge.sock'
        subprocess.run(['/usr/bin/open','-n','-g',str(app),'--args','serve','--socket',str(path)],check=True)
        try:
            for _ in range(100):
                if path.is_socket():
                    break
                time.sleep(0.1)
            info = command(path,'diagnostics')
            if (info['protocolVersion'] != 6 or info['parentPid'] != 1 or
                    Path(info['executablePath']).resolve() != bridge.resolve()):
                raise RuntimeError('Unexpected helper identity')
            print(json.dumps({k: info[k] for k in ('protocolVersion','architectureVersion','arch',
                'accessibility','screenRecording')}),flush=True)
            if mode == 'diagnostics':
                return
            if mode == 'register' and not (info['accessibility'] and info['screenRecording']):
                command(path,'registerPermissions',90)
            grants = command(path,'checkPermissions',30)
            if grants['source']['attribution'] != 'helper-app' or grants['source']['pid'] != info['pid']:
                raise RuntimeError('Permission attributed to a different application')
            print(json.dumps(dict(attribution='helper-app',accessibility=grants['accessibility'],
                screenRecordingPreflight=grants['screenRecordingPreflight'],
                screenRecordingCapturable=grants['screenRecordingCapturable'])),flush=True)
            if not (grants['accessibility'] and grants['screenRecordingCapturable']):
                raise SystemExit(2)
            if mode=='acceptance':
                acceptance(Path(tmp),*isolated_pi(path))
            elif mode in trials:
                import runpy
                runpy.run_path(str(root/'scripts/p7-live.py'))['verify'](root,Path(tmp),*isolated_pi(path),mode)
            elif mode=='observe':
                args,env=isolated_pi(path)
                subprocess.run(args,cwd=tmp,env=env,check=True)
            elif mode=='live':
                import runpy
                runpy.run_path(str(root/'scripts/p6-live.py'))['verify'](root,Path(tmp),*isolated_pi(path))
        finally:
            if path.is_socket():
                try:
                    command(path,'shutdown',2)
                except OSError:
                    pass
                time.sleep(0.4)


if __name__ == '__main__':
    run(sys.argv[1] if len(sys.argv)>1 else 'diagnostics')
