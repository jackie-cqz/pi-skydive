"""Exercise the installed Pi extension in a fresh, unsaved interactive TUI."""
import fcntl,json,os,pty,select,struct,subprocess,sys,tempfile,termios,time
from pathlib import Path

if sys.argv[1:]!=['--paid-deepseek']:raise SystemExit('Requires --paid-deepseek')
spec=json.loads(os.environ['SKY_TRIAL'])
measure=spec.get('measure',False)
native=spec.get('native',False)
audit=Path(__file__).with_name('native-audit.ts' if native else 'paired.ts' if measure else 'daily-audit.ts').resolve()
with tempfile.TemporaryDirectory(dir='/private/tmp',prefix='sky-tui-') as tmp:
    master,slave=pty.openpty()
    fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',60,200,0,0))
    env={k:os.environ[k] for k in ('PATH','HOME','SKY_TRIAL')}
    env.update(TMPDIR=tmp,TERM='xterm-256color')
    if not native:env['PI_SKYDIVE_MODE']='planned'
    if spec.get('profile') in ('direct','local','batch','stream','shadow','transfer','step'):
        mode=spec['profile']
        env.update(PI_SKYDIVE_PLAN='auto',
                   PI_SKYDIVE_AUTONOMOUS=mode if mode in ('local','batch','stream','shadow') else 'off')
    if spec.get('general')=='step':env.update(PI_SKYDIVE_PLAN='step')
    if spec.get('general') in ('batch','shadow','stream'):
        env.update(PI_SKYDIVE_PLAN='auto',PI_SKYDIVE_GENERAL=spec['general'])
    if measure:env.update(PI_SKYDIVE_TRACE='metrics')
    host=subprocess.Popen(['pi',*(['--no-extensions'] if measure else []),'--no-session','--no-mcp','--no-context-files','--no-skills',
        '--no-prompt-templates','--no-themes','--no-builtin-tools','--tui-mode','regular',
        '-e',str(audit),'--model','deepseek/deepseek-v4-flash','--thinking','off'],
        env=env,cwd=tmp,stdin=slave,stdout=slave,stderr=slave)
    os.close(slave)
    info={'results':[]}
    reloading=sent=False
    try:
        until=time.monotonic()+110
        while host.poll() is None and time.monotonic()<until:
            if select.select([master],[],[],.05)[0]:os.read(master,65536)
            try:info=json.loads((Path(tmp)/'status.json').read_text())
            except (FileNotFoundError,json.JSONDecodeError):continue
            if info['status'] in ('done','unavailable','veto'):break
            if info['status']!='ready':continue
            if not reloading:
                time.sleep(.8)
                os.write(master,b'/reload\r')
                reloading=True
            elif info['reloaded'] and not sent:
                time.sleep(.7)
                os.write(master,(spec['userText']+'\r').encode())
                sent=True
        else:info['status']='timeout'
        print(json.dumps(info))
    finally:
        if host.poll() is None:
            host.terminate()
            try:host.wait(timeout=5)
            except subprocess.TimeoutExpired:host.kill();host.wait()
        os.close(master)
