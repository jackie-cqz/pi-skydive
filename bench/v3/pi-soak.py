"""Run a fresh, real Pi TUI and exit normally in every round. No online model."""
import argparse,fcntl,json,os,pty,secrets,select,struct,subprocess,tempfile,termios,time
from pathlib import Path

root=Path(__file__).resolve().parents[2]
app=root/'dist/v3/SkydiveScope.app'
def dirs():
    return set(Path('/private/tmp').glob('sky-daily-??????'))

def trial(title,base):
    master,slave=pty.openpty()
    fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',50,180,0,0))
    env=dict(HOME=os.environ['HOME'],PATH=os.environ['PATH'],TMPDIR=str(base),TERM='xterm-256color',
        PI_CODING_AGENT_DIR=str(base/'pi'),PI_OFFLINE='1',PI_SKYDIVE_MODE='planned',PI_SKYDIVE_REUSE='turn',
        PI_SKYDIVE_TRACE='metrics',SKY_SCOPE=title)
    host=subprocess.Popen(['pi','--no-session','--no-mcp','--no-extensions','--no-context-files','--no-skills',
        '--no-prompt-templates','--no-themes','--no-builtin-tools','--tui-mode','regular',
        '-e',str(root/'bench/v3/soak-provider.ts'),'--model','scope-offline/scope'],
        cwd=base,env=env,stdin=slave,stdout=slave,stderr=slave)
    os.close(slave)
    sent=closing=False
    status=base/'summary.json'
    until=time.monotonic()+60
    try:
        while host.poll() is None and time.monotonic()<until:
            if select.select([master],[],[],.04)[0]:
                try:os.read(master,65536)
                except OSError:break
            try:row=json.loads(status.read_text())
            except (FileNotFoundError,json.JSONDecodeError):continue
            assert row['phase']!='unavailable'
            if not sent and row['phase']=='ready':
                time.sleep(.35)
                os.write(master,b'scope\r')
                sent=True
            if row['phase']=='done' and not closing:
                time.sleep(.12)
                os.write(master,b'/quit\r')
                closing=True
        assert host.wait(timeout=3)==0 and closing,'Pi failed to exit normally'
        row=json.loads(status.read_text())
        assert row['phase']=='closed' and row['privateLog'],row
        assert all(row[k] for k in ('watch','ocr','popup','drivePreflight')),row
        assert row['cleaned']==row['helpers']==row['workers']==2 and row['failed']==row['writes']==0,row
        assert row['rss']>0 and len(row['results'])==2,row
        return row
    finally:
        if host.poll() is None:
            host.terminate()
            try:host.wait(timeout=3)
            except subprocess.TimeoutExpired:host.kill();host.wait()
        os.close(master)

def main(n):
    subprocess.run(['codesign','--verify','--strict',app],check=True)
    nonce=secrets.token_hex(8)
    sample=subprocess.Popen([app/'Contents/MacOS/SkydiveScope',nonce],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    original=dirs()
    try:
        assert json.loads(sample.stdout.readline())['event']=='ready'
        assert json.loads(sample.stdout.readline())['event']=='popup'
        time.sleep(1)
        identity=json.loads(subprocess.check_output([root/'native/.build/system/SkydiveApps'],
            input=b'{"operation":"find","query":"SkydiveScope"}\n',timeout=8))
        assert len(identity)==1 and identity[0]['pid']==sample.pid and identity[0]['path']==str(app)
        for i in range(n):
            with tempfile.TemporaryDirectory(dir='/private/tmp',prefix='sky-scope-') as folder:
                row=trial('SkydiveScope '+nonce,Path(folder))
            assert not (dirs()-original),'daily directory outlived Pi'
            assert sample.poll() is None
            print(json.dumps(dict(index=i,piExit=True,**row)),flush=True)
    finally:
        sample.stdin.close()
        sample.wait(timeout=4)
    assert sample.stdout.read()=='','unexpected input to fixture'
    remaining=dirs()-original
    print(json.dumps(dict(n=n,globalNewDirs=len(remaining),globalNewSockets=sum(
        (d/'bridge.sock').exists() for d in remaining),piExits=n)),flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--native',required=True,action='store_true')
    parser.add_argument('--local-ocr',required=True,action='store_true')
    parser.add_argument('rounds',type=int,choices=range(1,101))
    main(parser.parse_args().rounds)
