"""Explicit, interleaved Pi trials. Only generated form data. Never save PTY output."""
import argparse,fcntl,json,os,pty,random,secrets,select,struct,subprocess,tempfile,termios,time
from pathlib import Path

root=Path(__file__).resolve().parents[2]
app=root/'dist/v3/SkydiveBench.app'
def trial(group,count,index,form,title,wid,channel,command):
    with tempfile.TemporaryDirectory(dir='/private/tmp',prefix='sky-e2e-') as folder:
        base=Path(folder)
        master,slave=pty.openpty()
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',60,200,0,0))
        env=dict(HOME=os.environ['HOME'],PATH=os.environ['PATH'],TMPDIR=folder,TERM='xterm-256color',
            PI_SKYDIVE_PLAN=dict(A='step',B='step',C='batch',D='stream',F='auto')[group],
            PI_SKYDIVE_REUSE='off' if group=='A' else 'turn',PI_SKYDIVE_TRACE='metrics',
            SKY_COUNT=str(count),SKY_GROUP=group,SKY_WINDOW=str(wid),SKY_TITLE=title)
        host=subprocess.Popen(['pi','--no-session','--no-mcp','--no-extensions','--no-context-files','--no-skills',
            '--no-prompt-templates','--no-themes','--no-builtin-tools','--tui-mode','regular',
            '-e',str(root/'bench/v3/pi.ts'),'--model','deepseek/deepseek-v4-flash','--thinking','off'],
            cwd=base,env=env,stdin=slave,stdout=slave,stderr=slave)
        os.close(slave)
        info={}
        sent=False
        flags=set()
        begin=time.monotonic()
        try:
            while host.poll() is None and time.monotonic()-begin<105:
                if select.select([master],[],[],.03)[0]:
                    data=os.read(master,65536).lower()
                    flags.update(t for t in ('rate limit','timeout','retrying','connection error','request failed','auth error','failed to fetch','approval required') if t.encode() in data)
                try:info=json.loads((base/'status.json').read_text())
                except (FileNotFoundError,json.JSONDecodeError):continue
                if info['status']=='ready' and not sent:
                    time.sleep(.55)
                    rows=json.loads(subprocess.check_output([root/'native/.build/system/SkydiveApps'],
                        input=b'{"operation":"find","query":"SkydiveBench"}\n',timeout=8))
                    assert len(rows)==1 and rows[0]['pid']==form.pid and rows[0]['path']==str(app)
                    prep=channel('reset','reset')
                    if not prep['available'] or not rows[0].get('visibleWindow') or prep['id']!=wid:
                        info['status']='fixture_unavailable'
                        break
                    del command[:]
                    sync=[]
                    for _ in range(6):
                        t=time.time_ns()/1e6
                        at=channel('ping','pong')['at']
                        end=time.time_ns()/1e6
                        sync.append(((end-t)/2,(t+end)/2-at))
                    error,offset=min(sync)
                    text='在 SkydiveBench 中'+'，'.join(k+'填成VAL-'+str(i+1) for i,k in enumerate(['分类','负责人','项目','地点','颜色','备注'][:count]))+'，核对后停止'
                    t0=time.time_ns()/1e6
                    os.write(master,(text+'\r').encode())
                    sent=True
                if info['status'] in ['unavailable','done']:break
            else:
                info['status']='timeout'
                print('timeout diagnostics',sorted(flags),[e['name'] for e in info.get('events',[])][-6:],flush=True)
            status=channel('status','status')
            effects=[r for r in command if r['event']=='effect']
            indices=[r['index'] for r in effects]
            received=status['values']==['VAL-'+str(i+1) for i in range(count)] and indices==list(range(count))
            summary=dict(visible=status['available'],sameWindow=status['id']==wid,group=group,count=count,index=index,status=info.get('status'),build=info.get('build'),
              order=indices,received=received,denied=info.get('denied'),calls=info.get('calls'),results=info.get('results'),outer=info.get('usage'))
            if sent:
                origin=info.get('origin',t0)
                events=info.get('events',[])
                for e in events:e['ms']=round(e['ms']+origin-t0,3)
                events.extend(dict(name='receiverEffect',value=r['index']+1,ms=round(r['at']+offset-t0,3)) for r in effects)
                summary.update(events=sorted(events,key=lambda e:e['ms']),error=error+max([e['value'] for e in events if e['name']=='clockError']+[0]))
            summary['ok']=received and not summary['denied'] and info['status']=='done' and any(e['name']=='outerAnswerEnd' for e in summary.get('events',[])) and bool(summary['results']) and summary['results'][-1]['state']=='verified'
            if group=='F':
                summary['ok']=summary['ok'] and summary['results'][-1].get('modelRequests')==0
            return summary
        finally:
            if host.poll() is None:
                host.terminate()
                try:host.wait(timeout=4)
                except subprocess.TimeoutExpired:host.kill();host.wait()
            os.close(master)
def run(count,args,g,i):
    nonce=secrets.token_hex(8)
    proc=subprocess.Popen([app/'Contents/MacOS/SkydiveBench',nonce,str(count)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
    events=[]
    def channel(cmd,event):
        if cmd:proc.stdin.write(cmd+'\n');proc.stdin.flush()
        while True:
            row=json.loads(proc.stdout.readline())
            events.append(row)
            if row['event']==event:return row
    try:
        wid=channel(None,'ready')['id']
        row=trial(g,count,i,proc,'SkydiveBench '+nonce,wid,channel,events)
        with args.output.open('a') as out:out.write(json.dumps(row)+'\n')
        print(g,count,i,row['status'],row['ok'],row['order'],[r.get('reason') or r.get('state') for r in row['results'] or []],flush=True)
        if row['status']=='unavailable' or any(n!=v for n,v in enumerate(row['order'])) or (args.smoke and not row['ok']):
            raise RuntimeError('trial failed, review numeric report')
        return row
    finally:
        proc.stdin.close()
        proc.wait(timeout=4)
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--paid-deepseek',required=True,action='store_true')
    p.add_argument('--native',required=True,action='store_true')
    p.add_argument('--smoke',action='store_true')
    p.add_argument('--groups',default='A,B,C,D')
    p.add_argument('--counts',default='4')
    p.add_argument('--start',type=int,default=0)
    p.add_argument('--rounds',type=int,default=1)
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args()
    subprocess.run(['codesign','--verify','--strict',app],check=True)
    groups=args.groups.split(',')
    assert set(groups)<=set('ABCDF') and len(groups)==len(set(groups))
    seen=set()
    failures=0
    if args.output.exists():
        for line in args.output.read_text().splitlines():
            r=json.loads(line)
            seen.add((r['count'],r['index'],r['group']))
    for i in range(args.start,args.start+args.rounds):
        for n in map(int,args.counts.split(',')):
            order=groups.copy()
            random.Random(812+i*10+n).shuffle(order)
            for g in order:
                if (n,i,g) in seen:continue
                row=run(n,args,g,i)
                failures=0 if row['ok'] else failures+1
                if failures>=2:raise RuntimeError('two consecutive failures, inspect before continuing')
