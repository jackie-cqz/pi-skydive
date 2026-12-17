"""Reproduce the original HTML fixture without editing or persisting Pi settings."""
from html import unescape
from pathlib import Path
import json
import os
import subprocess
import tempfile

html = (Path(__file__).resolve().parents[2] / 'Pi-Skydive.html').read_text()
source = unescape(html.split('<code id="proof">', 1)[1].split('</code>', 1)[0])
with tempfile.TemporaryDirectory(prefix='pi-skydive-') as directory:
    root = Path(directory)
    (root / 'proof.ts').write_text(source)
    subprocess.run(
        ['pi', '--no-mcp', '--no-session', '--no-extensions', '-e', './proof.ts',
         '--mode', 'rpc', '--model', 'local-probe/fixture'],
        cwd=root, env=dict(os.environ, PI_CODING_AGENT_DIR=str(root / '.pi-test'), PI_OFFLINE='1'),
        input='{"type":"get_state"}\n', text=True, stdout=subprocess.DEVNULL,
        check=True, timeout=30,
    )
    trace = json.loads((root / 'trace.json').read_text())

print(json.dumps(trace, indent=2))
if trace.get('error') or not trace['tool'] or trace['mode'] != 'rpc' or trace['model'] != 'fixture':
    raise SystemExit('unexpected host state')
if len(trace['cases']) != 2:
    raise SystemExit('missing fixture case')
for case, (name, keys, terminal) in zip(trace['cases'], [
    ('full', ['7', '+', '2'], 'done'), ('cancel', ['7'], 'error')
]):
    events = case['events']
    chunks = [t for kind, t in events if kind == 'text_delta']
    if (case['test'] != name or len(chunks) != len(keys) + 1
            or case['accepted'] != [[k, t] for k, t in zip(keys, chunks[1:])]
            or events[-1][0] != terminal):
        raise SystemExit('unexpected stream or cancellation ordering')
