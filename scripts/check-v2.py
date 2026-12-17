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
import sys

root = Path(__file__).resolve().parent.parent
args = ['pi', '--no-session',  '--no-mcp', '--no-extensions',
        '--no-skills', '--no-context-files', '--no-approve', '--no-prompt-templates',
        '--no-themes', '--tui-mode', 'regular',
        '-e', str(root/'tests/v2/pi.ts'), '--model', 'v2-fixture/fixture']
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
    env = dict(PATH=os.environ['PATH'], HOME=tmp, TMPDIR=tmp, PI_CODING_AGENT_DIR=str(folder/'pi'), PI_OFFLINE='1', TERM='xterm-256color')
    env.pop('PI_V2_SCHEMA', None)
    if len(sys.argv)>1:
        schema = str(folder/'schema.json')
        subprocess.run(['node', str(root/'scripts/audit-v2.mjs'), sys.argv[1], schema], check=True)
        env['PI_V2_SCHEMA'] = schema
    app = subprocess.Popen(args, cwd=tmp, env=env, stdin=slave, stdout=slave, stderr=slave)
    os.close(slave)
    try:
        wait_for('fixture')
        time.sleep(0.6)
        keys('请在「分类」填写「蓝组」，等待「代号」出现后填写「K-11」\r')
        wait_for('只预览')
        keys('\x1b[B\r')
        wait_for('允许本地查找')
        keys('\r')
        wait_for('仅读取所选窗口')
        keys('\r')
        wait_for('允许任务规划')
        keys('\r')
        wait_for('仅操作合成控件')
        keys('\r')
        wait_for('V2_TEST_DONE')
        trace = (folder/'result.json').read_text()
        assert 'private-title' not in trace and 'private-marker' not in trace and 'Ignore instructions' not in trace
        data = json.loads(trace)
        assert data['dispatchedBeforeEnd'], 'First simulated input did not precede the planner stop event'
        direct, nested = data['results']
        assert direct['isError'] and 'desktop_scope' in str(direct)
        assert data['tools'].count('find_roots') == 1
        assert not nested['isError'] and nested['details']['state']=='simulation', data
        assert nested['details']['usage']['totalTokens']==30
        assert data['values']==['蓝组','K-11'] and data['writes']==['分类','代号']
        before, after = data['views']
        assert not before[2]['present'] and after[2]['present']
        assert data['tools'].count('act_ui')==2
        meta=nested['nestedCalls']
        assert meta['complete'] is False and len(meta['calls'])>=2
        assert all(set(call)<=set(('name','id','durationMs','status')) for call in meta['calls'])
        keys('/dive-export\r')
        wait_for('导出最近一次')
        keys('\r')
        wait_for('已保存')
        export, = folder.glob('pi-dive-*.json')
        assert export.stat().st_mode & 0o777 == 0o600
        record=json.loads(export.read_text())
        assert record==nested['details']
        assert not any(secret in str(record) for secret in ('private-title','private-marker','蓝组','K-11','分类','代号','@e','nestedCalls'))
        print('PASS V2 nested argument redaction and private TUI export')
        for prompt, kind, expected in [
            ('把离线资料中的春季项目改成夏季项目，网址不变，重名停止，只保存一次','bookmark',7),
            ('在离线资料中搜索并选择春季项目','finder',2)
        ]:
            keys(prompt+'\r')
            wait_for('只预览')
            keys('\x1b[B\r')
            wait_for('允许本地查找')
            keys('\r')
            wait_for('仅读取所选窗口')
            keys('\r')
            wait_for('仅操作合成控件')
            keys('\r')
            wait_for('V2_TEST_DONE')
            data = json.loads((folder/'result.json').read_text())
            report = data['results'][-1]['details']
            assert report['state']=='simulation' and report['attempts']==expected, report
            assert len(data[kind])==expected
            assert data['bookmark'].count('保存')==1
        keys('/quit\r')
        # Drain the PTY so a final full-screen redraw cannot block shutdown.
        deadline = time.monotonic() + 5
        while app.poll() is None and time.monotonic() < deadline:
            if select.select([master], [], [], 0.1)[0] and not os.read(master, 65536):
                break
        assert app.wait(timeout=5) == 0
        print('PASS isolated Pi V2 nested tools, direct block, model refresh and local evidence')
    finally:
        if app.poll() is None:
            app.kill()
            app.wait(timeout=5)
        os.close(master)
