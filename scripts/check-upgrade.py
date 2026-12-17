"""Offline lifecycle of the package and source-built helper in a disposable prefix."""
from pathlib import Path
import base64, hashlib, json, os, plistlib, shutil, subprocess, tempfile

root=Path(__file__).resolve().parents[1]
p6=root/'dist/p6'
pin=json.loads((root/'docs/verification/p6-live.json').read_text())
name='@injaneity/pi-computer-use'
versions={'0.5.0':('sha512-5uJ6TWnSkWBwRRGWGF1nMvyARlkJEDZsRkMmzTBOGQUNjulWMDztAv99OTdtWIGbSncRpYQQ15VGeFC/vq8hJQ==',
                   'c838d3a2ed6352fd7b4fb3ecd7a4ebd5692e1399','2ecaec4a62ecf1b6ea3446b97c57e810ade7cfa7'),
          '0.5.1':(pin['archiveIntegrity'],pin['revision'],pin['localBuild']['sourceGitBlobs']['bridge.swift'])}
def require(condition):
    if not condition:raise RuntimeError('lifecycle verification failed')
def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
def blob(path):
    data=path.read_bytes()
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def command(*args,**kwargs):
    return subprocess.run(args,check=True,timeout=120,capture_output=True,**kwargs).stdout
def lifecycle(directory):
    live=Path.home()/'Applications/Pi Skydive/pi-computer-use.app/Contents/MacOS/bridge'
    org=sha(live)
    require(org==pin['localBuild']['bridgeSha256'])
    work=Path(directory)
    (work/'package.json').write_text('{"private":true}')
    target=work/'node_modules'/name
    cursor=[p6/'swift'/n for n in ['agent_cursor.swift','agent_cursor_motion.swift']]
    for source in cursor:require(blob(source)==pin['localBuild']['sourceGitBlobs'][source.name])
    npm=['npm','--offline','--legacy-peer-deps','--ignore-scripts','--no-audit','--no-fund','--cache',str(work/'cache')]
    report={'localOnly':True,'scripts':False,'cursorSources':'pinned P6 Swift sources for both builds',
            'versions':versions,'steps':[]}
    installed=work/'pi-computer-use.app'
    for step,v in [('install','0.5.0'),('upgrade','0.5.1'),('rollback','0.5.0')]:
        archive=p6/f'injaneity-pi-computer-use-{v}.tgz'
        integrity='sha512-'+base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode()
        require(integrity==versions[v][0])
        command(*npm,'install',str(archive),cwd=work)
        package=json.loads((target/'package.json').read_text())
        source=target/'native/macos/bridge.swift'
        require(package['version']==v and package['name']==name and blob(source)==versions[v][2])
        built=work/(v+'.app')
        if not built.exists():
            (built/'Contents/MacOS').mkdir(parents=True)
            info=plistlib.loads((p6/'local/pi-computer-use.app/Contents/Info.plist').read_bytes())
            info.update(CFBundleVersion=v,CFBundleShortVersionString=v,CFBundleIdentifier='local.pi.skydive.lifecycle')
            (built/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
            command('swiftc','-target','arm64-apple-macosx14.0','-module-cache-path',root/'native/.build/cache',
                    *cursor,source,'-o',built/'Contents/MacOS/bridge')
            command('codesign','--force','-s','-',built)
        if installed.exists():shutil.rmtree(installed)
        shutil.copytree(built,installed)
        command('codesign','--verify','--strict',installed)
        exe=installed/'Contents/MacOS/bridge'
        result=json.loads(command(exe,input=b'{"id":"qa","cmd":"diagnostics"}\n',cwd=work))['result']
        require(result['protocolVersion']==6 and Path(result['executablePath']).resolve()==exe.resolve())
        report['steps'].append({'step':step,'version':v,'protocol':result['protocolVersion'],'binary':sha(exe),
                                'bridgeModule':sha(target/'src/bridge.ts'),'extension':sha(target/'extensions/computer-use.ts')})
    for field in ['binary','bridgeModule']:
        a,b,c=[s[field] for s in report['steps']]
        require(a==c and a!=b)
    command(*npm,'uninstall',name,cwd=work)
    shutil.rmtree(installed)
    require(not target.exists() and not installed.exists() and sha(live)==org)
    report.update(uninstalled=True,grantedHelperUnchanged=True)
    return report
if __name__=='__main__':
    with tempfile.TemporaryDirectory(dir='/tmp',prefix='sky-upgrade-') as scratch:
        try:report=lifecycle(scratch)
        except subprocess.CalledProcessError as err:
            print(err.stderr.decode(errors='replace')[-800:]);raise
        (root/'dist/acceptance/lifecycle.json').write_text(json.dumps(report,indent=2)+'\n')
        print('PASS isolated install, upgrade, rollback and uninstall')
