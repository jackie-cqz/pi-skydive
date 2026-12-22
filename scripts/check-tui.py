"""Run the real Pi terminal with an offline provider, a private PTY and no desktop access."""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import struct
import subprocess
import tempfile
import termios
import time

root = Path(__file__).resolve().parent.parent
args = ['pi', '--no-session', '--tools', 'dive_task', '--no-mcp', '--no-extensions',
        '--no-skills', '--no-context-files', '--no-approve', '--no-prompt-templates',
        '--no-themes', '--tui-mode', 'regular', '-e', str(root/'extensions/pi-dive.ts'),
        '-e', str(root/'tests/pi-fixture.ts'), '--model', 'dive-offline/fixture']
ansi = re.compile(r'\x1b\[[0-9;?<>]*[a-zA-Z]|\x1b\][^\x07]*\x07')


def wait_for(text):
    data = b''
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if select.select([master], [], [], 0.2)[0]:
            data += os.read(master, 65536)
            if text in ansi.sub('', data.decode(errors='replace')):
                return
        if app.poll() is not None:
            break
    raise AssertionError((text, ansi.sub('', data.decode(errors='replace'))[-900:]))


def keys(sequence):
    os.write(master, sequence.encode())


with tempfile.TemporaryDirectory(prefix='sky-tui-', dir='/tmp') as tmp:
    folder = Path(tmp)
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
    env = dict(os.environ, PI_SKYDIVE_MODE='planned', PI_CODING_AGENT_DIR=str(folder/'pi'), PI_OFFLINE='1', TERM='xterm-256color')
    app = subprocess.Popen(args, cwd=tmp, env=env, stdin=slave, stdout=slave, stderr=slave)
    os.close(slave)
    try:
        wait_for('fixture')
        time.sleep(0.6)
        keys('outer-only-marker\r')
        wait_for('本地预览')
        keys('\x1b[B\r')
        wait_for('允许发送给模型')
        keys('\r')
        wait_for('OFFLINE_FIXTURE_DONE')
        assert 'outer-only-marker' not in (folder/'nested.json').read_text()
        result, = json.loads((folder/'results.json').read_text())
        assert not result['isError'] and '预计结果 9' in str(result['content']), result
        keys('/dive-export\r')
        wait_for('导出最近一次')
        keys('\r')
        wait_for('已保存')
        report, = folder.glob('pi-dive-*.json')
        trace = json.loads(report.read_text())
        assert trace['state'] == 'preview' and trace['verified'] == 4
        assert trace['usage']['totalTokens'] == 25 and report.stat().st_mode & 0o777 == 0o600
        keys('/dive 7+2\r')
        wait_for('本地预览')
        keys('\x1b[B\r')
        wait_for('允许发送给模型')
        keys('\r')
        deadline = time.monotonic() + 3
        pending = b''
        while not (folder/'waiting').exists() and time.monotonic() < deadline:
            if select.select([master], [], [], 0.02)[0]:
                pending += os.read(master, 65536)
        assert (folder/'waiting').exists(), ansi.sub('',pending.decode(errors='replace'))[-800:]
        keys('\x1b[120;6u')  # Ctrl+Shift+X in the extended keyboard protocol.
        wait_for('已取消')
        assert (folder/'cancelled').read_text() == 'yes'
        keys('/dive-desktop finder select "Report"\r')
        wait_for('仅预览计划')
        keys('\r')
        wait_for('计划预览通过')
        keys('desktop-tool-marker\r')
        wait_for('仅预览计划')
        keys('\r')
        wait_for('OFFLINE_DESKTOP_DONE')
        result = json.loads((folder/'results.json').read_text())[-1]
        assert not result['isError'] and result['details'] == {
            'state':'preview','profile':'excel','operations':2,'writes':0,'simulated':True
        }, result
        keys('/quit\r')
        # Drain the PTY so a final full-screen redraw cannot block shutdown.
        deadline = time.monotonic() + 5
        while app.poll() is None and time.monotonic() < deadline:
            if select.select([master], [], [], 0.1)[0] and not os.read(master, 65536):
                break
        assert app.wait(timeout=5) == 0
        print('PASS Pi TUI tool call, nested offline preview, usage, result, private export, cancellation and P5 command + structured tool previews')
    finally:
        if app.poll() is None:
            app.kill()
            app.wait(timeout=5)
        os.close(master)
